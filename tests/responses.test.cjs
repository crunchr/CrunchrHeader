const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const source = (file) => readFileSync(join(__dirname, '..', file), 'utf8');
const clone = (value) => structuredClone(value);
// Values from the VM realm have other Array prototypes; compare them as JSON.
const plain = (value) => JSON.parse(JSON.stringify(value));
const decode = (base64) => Buffer.from(base64, 'base64').toString('utf8');

function loadShared() {
  const context = vm.createContext({ crypto: webcrypto, structuredClone, console });
  vm.runInContext(source('responses-shared.js'), context);
  return context.ResponseRules;
}

/** A fake Chrome with storage, tabs, action and a scriptable debugger. */
function engineFixture({ tabs = [1, 2] } = {}) {
  const local = {};
  const session = {};
  const listeners = { storage: [], event: [], detach: [], created: [], updated: [], removed: [], message: [] };
  const attached = new Set();
  const commands = [];
  const badges = {};
  let responseBody = { body: '{"ok":true}', base64Encoded: false };
  const storageArea = (data, name) => ({
    async get(key) {
      const keys = Array.isArray(key) ? key : [key];
      return clone(Object.fromEntries(keys.filter((k) => k in data).map((k) => [k, data[k]])));
    },
    async set(values) {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        changes[key] = { oldValue: clone(data[key]), newValue: clone(value) };
        data[key] = clone(value);
      }
      listeners.storage.forEach((handler) => handler(changes, name));
    },
  });
  const chrome = {
    storage: {
      local: storageArea(local, 'local'),
      session: storageArea(session, 'session'),
      onChanged: { addListener: (handler) => listeners.storage.push(handler) },
    },
    tabs: {
      async query() { return tabs.map((id) => ({ id })); },
      onCreated: { addListener: (handler) => listeners.created.push(handler) },
      onUpdated: { addListener: (handler) => listeners.updated.push(handler) },
      onRemoved: { addListener: (handler) => listeners.removed.push(handler) },
    },
    action: {
      async setBadgeText({ tabId, text }) { badges[tabId] = text; },
      async setBadgeBackgroundColor() {},
      async setTitle() {},
      async getTitle() { return 'Crunchr Toolkit — off'; },
    },
    debugger: {
      async attach({ tabId }) {
        if (tabId === 99) throw new Error('Cannot access a chrome:// URL');
        if (attached.has(tabId)) throw new Error(`Another debugger is already attached to the tab with id: ${tabId}.`);
        attached.add(tabId);
      },
      async detach({ tabId }) {
        if (!attached.delete(tabId)) throw new Error('Debugger is not attached');
      },
      async getTargets() { return [...attached].map((tabId) => ({ tabId, attached: true })); },
      async sendCommand({ tabId }, method, params) {
        if (!attached.has(tabId)) throw new Error('Debugger is not attached');
        commands.push({ tabId, method, params: clone(params) });
        if (method === 'Fetch.getResponseBody') return clone(responseBody);
        return {};
      },
      onEvent: { addListener: (handler) => listeners.event.push(handler) },
      onDetach: { addListener: (handler) => listeners.detach.push(handler) },
    },
    runtime: { onMessage: { addListener: (handler) => listeners.message.push(handler) } },
  };
  const context = vm.createContext({
    chrome, crypto: webcrypto, structuredClone, console: { error() {}, warn() {} },
    setTimeout, TextEncoder, btoa,
  });
  vm.runInContext(source('responses-shared.js'), context);
  vm.runInContext(source('responses.js'), context);
  const settle = async () => {
    for (let index = 0; index < 6; index++) await new Promise(setImmediate);
  };
  return {
    chrome, local, session, attached, commands, badges, settle,
    rules: context.ResponseRules,
    setResponseBody: (value) => { responseBody = value; },
    async setRules(state) {
      await chrome.storage.local.set({ responseRulesState: context.ResponseRules.normalizeState(state) });
      await settle();
    },
    async pause(tabId, params) {
      commands.length = 0;
      listeners.event.forEach((handler) => handler({ tabId }, 'Fetch.requestPaused', { requestId: 'r1', ...params }));
      await settle();
      return commands.filter((command) => command.method !== 'Fetch.enable');
    },
    detach: (tabId, reason) => listeners.detach.forEach((handler) => handler({ tabId }, reason)),
    update: (tabId, info) => listeners.updated.forEach((handler) => handler(tabId, info)),
  };
}

const rule = (overrides) => ({ name: 'Rule', urlPattern: '/api/employees', ...overrides });
const request = (method = 'GET', url = 'https://app.test/api/employees?page=1', headers = {}) => ({ method, url, headers });

test('new rules start as switched-off 200 OK mocks; imported rules keep their setting', () => {
  const R = loadShared();
  const fresh = R.createRule();
  assert.equal(fresh.skipServer, true);
  assert.equal(fresh.status, null); // a mock without a status answers 200
  assert.equal(fresh.enabled, false);
  // A half-typed URL must not mock anything until the rule is switched on.
  const typing = { enabled: true, rules: [{ ...fresh, urlPattern: 'h' }] };
  assert.equal(R.findRule(typing, 'GET', 'https://app.test/api'), null);
  assert.equal(R.hasActiveRules(typing), false);
  assert.equal(R.normalizeState({ rules: [{ urlPattern: '/x', status: 500 }] }).rules[0].skipServer, false);
  assert.deepEqual(plain(R.validateRule({ ...fresh, urlPattern: '/api/x' })), []);
});

test('validation explains incomplete rules and accepts complete ones', () => {
  const R = loadShared();
  const blank = R.normalizeState({ rules: [{}] }).rules[0];
  assert.match(R.validateRule(blank).join(' '), /URL/);
  assert.match(R.validateRule(R.normalizeState({ rules: [rule({})] }).rules[0]).join(' '), /Choose what to change/);
  assert.match(R.validateRule(R.normalizeState({ rules: [rule({ status: 42 })] }).rules[0]).join(' '), /100 and 599/);
  assert.match(R.validateRule(R.normalizeState({ rules: [rule({ isRegex: true, urlPattern: '(' , status: 500 })] }).rules[0]).join(' '), /regex/);
  assert.deepEqual(plain(R.validateRule(R.normalizeState({ rules: [rule({ status: 500 })] }).rules[0])), []);
  assert.equal(R.warnRule(R.normalizeState({ rules: [rule({ body: '{oops' })] }).rules[0]).length, 1);
  assert.equal(R.warnRule(R.normalizeState({ rules: [rule({ body: '{"a":1}' })] }).rules[0]).length, 0);
});

test('matching uses method, URL contains or regex, and the first rule wins', () => {
  const R = loadShared();
  const state = R.normalizeState({
    enabled: true,
    rules: [
      rule({ name: 'disabled', enabled: false, status: 401 }),
      rule({ name: 'post', method: 'POST', status: 422 }),
      rule({ name: 'regex', isRegex: true, urlPattern: '/api/employees/\\d+$', status: 404 }),
      rule({ name: 'any', status: 500 }),
    ],
  });
  assert.equal(R.findRule(state, 'POST', 'https://x/api/employees').name, 'post');
  assert.equal(R.findRule(state, 'GET', 'https://x/api/employees/12').name, 'regex');
  assert.equal(R.findRule(state, 'get', 'https://x/api/employees?q=1').name, 'any');
  assert.equal(R.findRule(state, 'GET', 'https://x/api/payroll'), null);
  assert.equal(R.findRule({ ...state, enabled: false }, 'GET', 'https://x/api/employees'), null);
});

test('Fetch patterns only pause requests that a rule can affect', () => {
  const R = loadShared();
  const patterns = R.fetchPatterns(R.normalizeState({
    enabled: true,
    rules: [rule({ status: 500 }), rule({ urlPattern: '/mock?*', skipServer: true }), rule({ urlPattern: '/off', enabled: false, fail: 'Failed' })],
  }));
  assert.deepEqual(
    plain(patterns).map((p) => `${p.urlPattern} ${p.resourceType ?? 'Any'} ${p.requestStage}`).sort(),
    [
      '*/api/employees* Fetch Response', '*/api/employees* XHR Response',
      '*/mock\\?\\** Any Request', '*/mock\\?\\** Fetch Request', '*/mock\\?\\** XHR Request',
    ],
  );
  assert.deepEqual(plain(R.fetchPatterns(R.normalizeState({ enabled: false, rules: [rule({ status: 500 })] }))), []);
});

test('the debugger attaches only while Responses is on with an active rule', async () => {
  const f = engineFixture({ tabs: [1, 2, 99] });
  await f.settle();
  assert.equal(f.attached.size, 0);
  await f.setRules({ enabled: true, rules: [rule({})] }); // incomplete rule
  assert.equal(f.attached.size, 0);
  await f.setRules({ enabled: true, rules: [rule({ status: 500 })] });
  assert.deepEqual([...f.attached].sort(), [1, 2]); // chrome:// tab 99 is skipped
  assert.ok(f.commands.some((c) => c.method === 'Fetch.enable' && c.params.patterns.length === 2));
  await f.setRules({ enabled: false, rules: [rule({ status: 500 })] });
  assert.equal(f.attached.size, 0);
});

test('status and body changes rewrite the real response and are logged', async () => {
  const f = engineFixture();
  await f.setRules({ enabled: true, rules: [rule({ name: 'Payroll 500', status: 500 })] });
  const sent = await f.pause(1, {
    request: request(), resourceType: 'Fetch', responseStatusCode: 200,
    responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Content-Encoding', value: 'gzip' }, { name: 'Content-Length', value: '9' }],
  });
  assert.deepEqual(sent.map((c) => c.method), ['Fetch.getResponseBody', 'Fetch.fulfillRequest']);
  const fulfill = sent[1].params;
  assert.equal(fulfill.responseCode, 500);
  assert.equal(decode(fulfill.body), '{"ok":true}');
  assert.deepEqual(fulfill.responseHeaders.map((h) => h.name), ['Content-Type', 'x-crunchr-toolkit-rule']);
  assert.equal(fulfill.responseHeaders[1].value, 'Payroll 500');
  const activity = f.session.responseActivity[1];
  assert.equal(activity.count, 1);
  assert.equal(activity.entries[0].from, 200);
  assert.equal(activity.entries[0].to, 500);
  assert.equal(f.badges[1], '1');

  await f.setRules({ enabled: true, rules: [rule({ name: 'Empty list', body: '{"data":[]}' })] });
  const replaced = await f.pause(1, { request: request(), resourceType: 'XHR', responseStatusCode: 201, responseHeaders: [] });
  assert.deepEqual(replaced.map((c) => c.method), ['Fetch.fulfillRequest']);
  assert.equal(replaced[0].params.responseCode, 201);
  assert.equal(replaced[0].params.responseHeaders.at(-1).value, 'Empty list');
  assert.equal(decode(replaced[0].params.body), '{"data":[]}');
  assert.ok(replaced[0].params.responseHeaders.some((h) => h.name === 'content-type'));
  assert.equal(f.badges[1], '2');
});

test('mocks skip the server, answer CORS preflights and default to 200', async () => {
  const f = engineFixture();
  await f.setRules({ enabled: true, rules: [rule({ name: 'Café → 200', skipServer: true, body: '[1,2]' })] });
  const origin = { Origin: 'https://app.test' };
  const sent = await f.pause(1, { request: request('GET', 'https://api.test/api/employees', origin), resourceType: 'Fetch' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'Fetch.fulfillRequest');
  assert.equal(sent[0].params.responseCode, 200);
  assert.equal(decode(sent[0].params.body), '[1,2]');
  const headers = Object.fromEntries(sent[0].params.responseHeaders.map((h) => [h.name, h.value]));
  assert.equal(headers['access-control-allow-origin'], 'https://app.test');
  assert.match(headers['content-type'], /json/);
  assert.equal(headers['x-crunchr-toolkit-rule'], 'Cafe -> 200');

  const preflight = await f.pause(1, {
    request: request('OPTIONS', 'https://api.test/api/employees', { ...origin, 'Access-Control-Request-Method': 'GET' }),
    resourceType: 'Other',
  });
  assert.equal(preflight.length, 1);
  assert.equal(preflight[0].params.responseCode, 204);
  assert.equal(f.session.responseActivity[1].count, 1); // preflights are not counted
});

test('fail, delay and unmatched requests', async () => {
  const f = engineFixture();
  await f.setRules({
    enabled: true,
    rules: [
      rule({ name: 'Down', urlPattern: '/down', fail: 'TimedOut', status: 500 }),
      rule({ name: 'Slow', urlPattern: '/slow', delayMs: 30 }),
    ],
  });
  const failed = await f.pause(1, { request: request('GET', 'https://x/down'), resourceType: 'XHR' });
  assert.deepEqual(failed.map((c) => [c.method, c.params.errorReason]), [['Fetch.failRequest', 'TimedOut']]);

  const started = Date.now();
  const early = await f.pause(1, { request: request('GET', 'https://x/slow'), resourceType: 'Fetch' });
  assert.deepEqual(early, []); // still waiting
  await new Promise((resolve) => setTimeout(resolve, 60));
  await f.settle();
  assert.deepEqual(f.commands.map((c) => c.method), ['Fetch.continueRequest']);
  assert.ok(Date.now() - started >= 30);

  const image = await f.pause(1, { request: request('GET', 'https://x/down.png'), resourceType: 'Image' });
  assert.deepEqual(image.map((c) => c.method), ['Fetch.continueRequest']);
  const other = await f.pause(1, { request: request('GET', 'https://x/other'), resourceType: 'Fetch' });
  assert.deepEqual(other.map((c) => c.method), ['Fetch.continueRequest']);
  assert.deepEqual(f.session.responseActivity[1].entries.map((e) => e.kind), ['delay', 'fail']);
});

test('a page load resets the badge count; Cancel on the debugging bar turns Responses off', async () => {
  const f = engineFixture();
  await f.setRules({ enabled: true, rules: [rule({ status: 500 })] });
  await f.pause(2, { request: request(), resourceType: 'Fetch', responseStatusCode: 200, responseHeaders: [] });
  assert.equal(f.badges[2], '1');
  f.update(2, { status: 'loading' });
  await f.settle();
  assert.equal(f.badges[2], null);
  assert.equal(f.session.responseActivity[2].entries.length, 1);
  // Tabs without activity keep the global badge and tooltip.
  f.update(1, { status: 'loading' });
  await f.settle();
  assert.equal(1 in f.badges, false);
  assert.equal(1 in f.session.responseActivity, false);

  f.detach(1, 'canceled_by_user');
  await f.settle();
  assert.equal(f.local.responseRulesState.enabled, false);
});
