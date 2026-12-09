'use strict';

/**
 * Response rules engine (service worker). While Responses is on and at least
 * one rule is active, the extension attaches Chrome's debugger to every tab and
 * uses the DevTools Protocol Fetch domain to delay, fail, mock or rewrite
 * matching Fetch/XHR requests. Changes made this way appear in DevTools, and
 * Chrome's "is debugging this browser" bar shows that responses are modified.
 */
const ResponseEngine = (() => {
  const PROTOCOL_VERSION = '1.3';
  const RULE_HEADER = 'x-crunchr-toolkit-rule';
  const BADGE_COLOR = '#ea580c';
  const DEFAULT_BADGE_COLOR = '#2563eb';
  const attached = new Set();
  let state = ResponseRules.normalizeState(null);
  let ready;
  let queue = Promise.resolve();
  let activityQueue = Promise.resolve();

  /** Run attach/detach work one step at a time so rule changes cannot interleave. */
  function serial(task) {
    const run = queue.catch(() => undefined).then(task);
    queue = run.catch((error) => console.error('Response rules:', error));
    return run;
  }

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function headerValue(headers, name) {
    const wanted = name.toLowerCase();
    for (const [key, value] of Object.entries(headers ?? {})) {
      if (key.toLowerCase() === wanted) return value;
    }
    return undefined;
  }

  /** Header values must be ASCII; keep the rule name readable without breaking CDP. */
  function asciiHeader(value) {
    return String(value || 'Response rule')
      .replace(/[→⇒➜]/g, '->').replace(/[←⇐]/g, '<-').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
      .normalize('NFKD').replace(/[\u0300-\u036f]/g, '') // é -> e
      .replace(/[^\x20-\x7E]/g, '?').slice(0, 200);
  }

  function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
    }
    return btoa(binary);
  }

  function looksLikeJson(text) {
    try { JSON.parse(text); return true; } catch { return false; }
  }

  // ---------------------------------------------------------------- attaching

  async function ensureAttached(tabId) {
    if (!Number.isInteger(tabId) || tabId < 0) return false;
    const target = { tabId };
    if (!attached.has(tabId)) {
      try {
        await chrome.debugger.attach(target, PROTOCOL_VERSION);
      } catch (error) {
        // After a worker restart the session can still exist; anything else
        // (chrome:// pages, the Web Store) simply cannot be intercepted.
        if (!/already attached/i.test(error?.message ?? '')) return false;
      }
      attached.add(tabId);
    }
    try {
      await chrome.debugger.sendCommand(target, 'Fetch.enable', { patterns: ResponseRules.fetchPatterns(state) });
      return true;
    } catch (error) {
      // Never leave the debugger attached without interception.
      console.error(`Response rules: could not intercept tab ${tabId}.`, error);
      attached.delete(tabId);
      try { await chrome.debugger.detach(target); } catch { /* already gone */ }
      return false;
    }
  }

  async function detachAll() {
    const tabIds = new Set(attached);
    // The in-memory set is empty after a worker restart, so also try every tab
    // Chrome reports as debugged; detaching only ever affects our own sessions.
    try {
      for (const target of await chrome.debugger.getTargets()) {
        if (target.attached && Number.isInteger(target.tabId)) tabIds.add(target.tabId);
      }
    } catch { /* getTargets is best effort */ }
    attached.clear();
    await Promise.allSettled([...tabIds].map((tabId) => chrome.debugger.detach({ tabId })));
  }

  async function sync() {
    state = await ResponseRules.loadState();
    if (ResponseRules.hasActiveRules(state)) {
      const tabs = await chrome.tabs.query({});
      await Promise.allSettled(tabs.map((tab) => ensureAttached(tab.id)));
    } else {
      await detachAll();
    }
  }

  // ----------------------------------------------------------------- activity

  async function updateBadge(tabId, count) {
    try {
      if (count > 0) {
        await chrome.action.setBadgeText({ tabId, text: count > 99 ? '99+' : String(count) });
        await chrome.action.setBadgeBackgroundColor({ tabId, color: BADGE_COLOR });
        const globalTitle = await chrome.action.getTitle({});
        await chrome.action.setTitle({
          tabId,
          title: `${globalTitle}\n${count} ${count === 1 ? 'response' : 'responses'} modified on this tab`,
        });
      } else {
        await chrome.action.setBadgeText({ tabId, text: null });
        await chrome.action.setBadgeBackgroundColor({ tabId, color: DEFAULT_BADGE_COLOR });
        await chrome.action.setTitle({ tabId, title: await chrome.action.getTitle({}) });
      }
    } catch { /* the tab may have closed */ }
  }

  /** Change one tab's activity in session storage; writes are serialized. */
  function editActivity(tabId, change) {
    const run = activityQueue.catch(() => undefined).then(async () => {
      const key = ResponseRules.ACTIVITY_KEY;
      const all = (await chrome.storage.session.get(key))[key] ?? {};
      // Tabs without activity never got a badge or tooltip of their own; leave them alone.
      if (!all[tabId] && !change({ count: 0, entries: [] })) return;
      const current = all[tabId] ?? { count: 0, entries: [] };
      const next = change(current);
      if (next) all[tabId] = next;
      else delete all[tabId];
      await chrome.storage.session.set({ [key]: all });
      await updateBadge(tabId, next?.count ?? 0);
    });
    activityQueue = run.catch((error) => console.error('Response activity:', error));
    return run;
  }

  function record(tabId, rule, request, details) {
    const entry = {
      time: Date.now(),
      ruleId: rule.id,
      ruleName: rule.name,
      method: request.method,
      url: request.url,
      delayMs: rule.delayMs,
      ...details,
    };
    return editActivity(tabId, (current) => ({
      count: current.count + 1,
      entries: [entry, ...current.entries].slice(0, ResponseRules.MAX_ACTIVITY),
    }));
  }

  // ------------------------------------------------------------- interception

  async function handlePaused(tabId, paused) {
    const target = { tabId };
    const send = (command, params = {}) =>
      chrome.debugger.sendCommand(target, command, { requestId: paused.requestId, ...params });
    try {
      await ready;
      const isResponseStage = paused.responseStatusCode !== undefined || paused.responseErrorReason !== undefined;
      const request = paused.request;
      const isPreflight = paused.resourceType === 'Preflight' || (request.method === 'OPTIONS'
        && headerValue(request.headers, 'Access-Control-Request-Method') !== undefined);
      // Mock patterns pause every resource type; only API calls are changed.
      if (!isPreflight && !['XHR', 'Fetch'].includes(paused.resourceType)) return await send('Fetch.continueRequest');
      const method = isPreflight
        ? (headerValue(request.headers, 'Access-Control-Request-Method') ?? 'OPTIONS')
        : request.method;
      const rule = ResponseRules.findRule(state, method, request.url);

      if (!rule) return await send('Fetch.continueRequest');
      if (isResponseStage) return await modifyResponse(tabId, rule, paused, send);
      if (isPreflight) {
        if (rule.skipServer && !rule.fail) return await fulfillPreflight(request, send);
        return await send('Fetch.continueRequest');
      }

      if (rule.delayMs > 0) await sleep(rule.delayMs);
      if (rule.fail) {
        await send('Fetch.failRequest', { errorReason: rule.fail });
        await record(tabId, rule, { method, url: request.url }, { kind: 'fail', fail: rule.fail });
      } else if (rule.skipServer) {
        const status = await fulfillMock(rule, request, send);
        await record(tabId, rule, { method, url: request.url }, { kind: 'mock', to: status });
      } else {
        await send('Fetch.continueRequest');
        // Delay-only rules are finished here; others are logged at the response stage.
        if (!ResponseRules.modifiesResponse(rule)) {
          await record(tabId, rule, { method, url: request.url }, { kind: 'delay' });
        }
      }
    } catch (error) {
      console.warn('Response rules: could not handle', paused.request?.url, error);
      try { await send('Fetch.continueRequest'); } catch { /* request already gone */ }
    }
  }

  async function fulfillMock(rule, request, send) {
    const status = rule.status ?? 200;
    const body = rule.body ?? '';
    const headers = [
      { name: 'content-type', value: looksLikeJson(body) ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8' },
      { name: 'cache-control', value: 'no-store' },
      { name: RULE_HEADER, value: asciiHeader(rule.name) },
    ];
    const origin = headerValue(request.headers, 'Origin');
    if (origin) {
      headers.push(
        { name: 'access-control-allow-origin', value: origin },
        { name: 'access-control-allow-credentials', value: 'true' },
        { name: 'access-control-expose-headers', value: RULE_HEADER },
      );
    }
    await send('Fetch.fulfillRequest', { responseCode: status, responseHeaders: headers, body: toBase64(body) });
    return status;
  }

  function fulfillPreflight(request, send) {
    const origin = headerValue(request.headers, 'Origin') ?? '*';
    const headers = [
      { name: 'access-control-allow-origin', value: origin },
      { name: 'access-control-allow-credentials', value: 'true' },
      { name: 'access-control-allow-methods', value: headerValue(request.headers, 'Access-Control-Request-Method') ?? 'GET' },
      { name: 'access-control-max-age', value: '0' },
    ];
    const requestedHeaders = headerValue(request.headers, 'Access-Control-Request-Headers');
    if (requestedHeaders) headers.push({ name: 'access-control-allow-headers', value: requestedHeaders });
    return send('Fetch.fulfillRequest', { responseCode: 204, responseHeaders: headers, body: '' });
  }

  async function modifyResponse(tabId, rule, paused, send) {
    if (paused.responseErrorReason || !ResponseRules.modifiesResponse(rule)) return send('Fetch.continueRequest');
    const original = paused.responseStatusCode;
    let body;
    if (rule.body !== null) {
      body = toBase64(rule.body);
    } else {
      // Redirects and some empty responses have no body to read; keep them.
      let result;
      try { result = await send('Fetch.getResponseBody'); } catch { return send('Fetch.continueRequest'); }
      body = result.base64Encoded ? result.body : toBase64(result.body);
    }
    const status = rule.status ?? original;
    // getResponseBody returns decoded bytes, so the original length and
    // encoding no longer describe the body we send.
    const headers = (paused.responseHeaders ?? []).filter(({ name }) =>
      !['content-length', 'content-encoding', RULE_HEADER].includes(name.toLowerCase()));
    if (rule.body !== null && looksLikeJson(rule.body)
      && !headers.some(({ name }) => name.toLowerCase() === 'content-type')) {
      headers.push({ name: 'content-type', value: 'application/json; charset=utf-8' });
    }
    headers.push({ name: RULE_HEADER, value: asciiHeader(rule.name) });
    if (headers.some(({ name }) => name.toLowerCase() === 'access-control-allow-origin')
      && !headers.some(({ name }) => name.toLowerCase() === 'access-control-expose-headers')) {
      headers.push({ name: 'access-control-expose-headers', value: RULE_HEADER });
    }
    await send('Fetch.fulfillRequest', { responseCode: status, responseHeaders: headers, body });
    await record(tabId, rule, paused.request, {
      kind: 'modify', from: original, to: status, bodyReplaced: rule.body !== null,
    });
  }

  // ------------------------------------------------------------------- events

  function start() {
    ready = serial(sync);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[ResponseRules.STORAGE_KEY]) ready = serial(sync);
    });

    chrome.debugger.onEvent.addListener((source, method, params) => {
      if (method === 'Fetch.requestPaused' && Number.isInteger(source.tabId)) void handlePaused(source.tabId, params);
    });

    chrome.debugger.onDetach.addListener(async (source, reason) => {
      attached.delete(source.tabId);
      // "Cancel" on Chrome's debugging bar means: stop modifying responses.
      if (reason === 'canceled_by_user') {
        const current = await ResponseRules.loadState();
        if (current.enabled) await ResponseRules.saveState({ ...current, enabled: false });
      }
    });

    chrome.tabs.onCreated.addListener((tab) => {
      if (ResponseRules.hasActiveRules(state)) void serial(() => ensureAttached(tab.id));
    });

    chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
      if (changeInfo.status !== 'loading') return;
      // A new page load starts a new count; the activity list is kept.
      void editActivity(tabId, (current) => (current.entries.length ? { ...current, count: 0 } : null));
      if (ResponseRules.hasActiveRules(state) && !attached.has(tabId)) void serial(() => ensureAttached(tabId));
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      attached.delete(tabId);
      void editActivity(tabId, () => null);
    });

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type !== 'clearResponseActivity') return false;
      editActivity(message.tabId, () => null)
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({ ok: false, error: error.message }));
      return true;
    });
  }

  /**
   * A per-tab tooltip is a copy of the global one. After the global tooltip
   * changes (another header profile), rewrite the copies so none goes stale.
   */
  async function refreshTitles() {
    const all = (await chrome.storage.session.get(ResponseRules.ACTIVITY_KEY))[ResponseRules.ACTIVITY_KEY] ?? {};
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(tabs.map((tab) => updateBadge(tab.id, all[tab.id]?.count ?? 0)));
  }

  return { start, sync: () => serial(sync), refreshTitles, attachedTabs: () => [...attached] };
})();

ResponseEngine.start();
