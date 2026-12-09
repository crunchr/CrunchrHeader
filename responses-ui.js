'use strict';

/**
 * Headers | Responses view switch and the Responses editor, shared by the
 * toolbar popup and the full settings page. Every edit is saved straight to
 * storage; the service worker picks up the change and re-applies the rules.
 */
(() => {
  const $ = (id) => document.getElementById(id);
  const isSettingsPage = location.pathname.endsWith('/options.html');
  const el = {
    eyebrow: $('view-eyebrow'),
    tabs: document.querySelectorAll('.view-tab'),
    tabDot: $('responses-tab-dot'),
    headersTabDot: $('headers-tab-dot'),
    headersView: $('headers-view'),
    responsesView: $('responses-view'),
    enabled: $('responses-enabled'),
    enabledStatus: $('responses-status'),
    list: $('response-rules'),
    newRule: $('new-response-rule'),
    editor: $('response-editor'),
    empty: $('response-empty'),
    emptyAdd: $('response-empty-add'),
    name: $('response-rule-name'),
    ruleEnabled: $('response-rule-enabled'),
    moveUp: $('response-move-up'),
    moveDown: $('response-move-down'),
    duplicate: $('response-duplicate'),
    remove: $('response-delete'),
    method: $('response-method'),
    url: $('response-url'),
    regex: $('response-regex'),
    urlHelp: $('response-url-help'),
    outputCard: $('response-output-card'),
    statusMode: $('response-status-mode'),
    statusCode: $('response-status-code'),
    statusText: $('response-status-text'),
    bodyMode: $('response-body-mode'),
    body: $('response-body'),
    format: $('response-format'),
    bodyHint: $('response-body-hint'),
    skipServer: $('response-skip-server'),
    delayEnabled: $('response-delay-enabled'),
    delay: $('response-delay'),
    failEnabled: $('response-fail-enabled'),
    failReason: $('response-fail-reason'),
    errors: $('response-errors'),
    saveStatus: $('response-save-status'),
    activity: $('response-activity'),
    activityList: $('activity-list'),
    activityEmpty: $('activity-empty'),
    activityCount: $('activity-count'),
    activityClear: $('activity-clear'),
  };

  let state = ResponseRules.normalizeState(null);
  let selectedId = null;
  let currentTabId = null;
  let saveRevision = 0;
  const bodyDrafts = new Map();

  // ------------------------------------------------------------------ views

  function showView(view) {
    const responses = view === 'responses';
    el.headersView.hidden = responses;
    el.responsesView.hidden = !responses;
    el.tabs.forEach((tab) => tab.setAttribute('aria-selected', String(tab.dataset.view === view)));
    if (el.eyebrow) el.eyebrow.textContent = responses ? 'Response rules' : (isSettingsPage ? 'Full settings' : 'Header profiles');
    void chrome.storage.local.set({ [ResponseRules.VIEW_KEY]: view });
  }

  // ------------------------------------------------------------------ saving

  function selectedRule() {
    return state.rules.find((rule) => rule.id === selectedId) ?? null;
  }

  async function save() {
    const revision = ++saveRevision;
    el.saveStatus.textContent = 'Saving…';
    el.saveStatus.classList.add('dirty');
    try {
      await ResponseRules.saveState(state);
      if (revision !== saveRevision) return;
      const rule = selectedRule();
      const invalid = rule && rule.enabled && ResponseRules.validateRule(rule).length > 0;
      const off = rule && !rule.enabled;
      el.saveStatus.textContent = invalid ? 'Changes saved — rule not applied until fixed'
        : off ? 'Changes saved — switch the rule on when it’s ready' : 'All changes saved';
      el.saveStatus.classList.toggle('dirty', Boolean(invalid || off));
    } catch (error) {
      if (revision !== saveRevision) return;
      el.saveStatus.textContent = 'Couldn’t save changes';
      showErrors([error.message]);
    }
  }

  /** An edit in the editor: refresh dependent UI and save immediately. */
  function changed() {
    renderList();
    renderDependentFields();
    renderValidation();
    renderSwitch();
    void save();
  }

  // --------------------------------------------------------------- rendering

  function renderSwitch() {
    const active = state.rules.filter(ResponseRules.isActive).length;
    el.enabled.checked = state.enabled;
    el.enabled.setAttribute('aria-label', state.enabled ? 'Turn response rules off' : 'Turn response rules on');
    el.enabledStatus.textContent = !state.enabled
      ? 'Off'
      : active === 0 ? 'On — no active rules' : `On — ${active} active ${active === 1 ? 'rule' : 'rules'}`;
    if (el.tabDot) el.tabDot.hidden = !(state.enabled && active > 0);
  }

  function renderList() {
    el.list.replaceChildren();
    state.rules.forEach((rule) => {
      const row = document.createElement('div');
      row.className = 'profile-row response-row';
      row.classList.toggle('selected', rule.id === selectedId);
      row.classList.toggle('off', !rule.enabled);

      const select = document.createElement('button');
      select.type = 'button';
      select.className = 'profile-select';
      select.addEventListener('click', () => selectRule(rule.id));
      const name = document.createElement('strong');
      const invalid = rule.enabled && ResponseRules.validateRule(rule).length > 0;
      name.textContent = `${invalid ? '⚠ ' : ''}${rule.name || 'Untitled rule'}`;
      const summary = document.createElement('span');
      summary.textContent = `${ResponseRules.describeRule(rule)}${rule.urlPattern ? ` · ${rule.urlPattern}` : ''}`;
      summary.title = summary.textContent;
      select.append(name, summary);

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.checked = rule.enabled;
      toggle.title = rule.enabled ? 'Disable rule' : 'Enable rule';
      toggle.setAttribute('aria-label', `${rule.enabled ? 'Disable' : 'Enable'} ${rule.name || 'rule'}`);
      toggle.addEventListener('change', () => {
        rule.enabled = toggle.checked;
        if (rule.id === selectedId) el.ruleEnabled.checked = rule.enabled;
        changed();
      });
      row.append(select, toggle);
      el.list.append(row);
    });
  }

  function renderEditor() {
    const rule = selectedRule();
    el.editor.hidden = rule === null;
    el.empty.hidden = rule !== null;
    if (!rule) return;
    const index = state.rules.indexOf(rule);
    el.moveUp.disabled = index === 0;
    el.moveDown.disabled = index === state.rules.length - 1;
    el.name.value = rule.name;
    el.ruleEnabled.checked = rule.enabled;
    el.method.value = rule.method;
    el.url.value = rule.urlPattern;
    el.regex.checked = rule.isRegex;
    el.statusMode.value = statusModeFor(rule);
    el.statusCode.value = rule.status === null || ResponseRules.COMMON_STATUSES.includes(rule.status) ? '' : String(rule.status || '');
    el.bodyMode.value = rule.body === null ? 'keep' : 'replace';
    el.body.value = rule.body ?? bodyDrafts.get(rule.id) ?? '';
    el.skipServer.checked = rule.skipServer;
    el.delayEnabled.checked = rule.delayMs > 0;
    el.delay.value = rule.delayMs > 0 ? String(rule.delayMs) : '1000';
    el.failEnabled.checked = rule.fail !== null;
    el.failReason.value = rule.fail ?? 'Failed';
    renderDependentFields();
    renderValidation();
  }

  /** A mock has no original status; it answers 200 OK unless told otherwise. */
  function statusModeFor(rule) {
    if (rule.status === null) return rule.skipServer ? '200' : 'keep';
    return ResponseRules.COMMON_STATUSES.includes(rule.status) ? String(rule.status) : 'other';
  }

  /** Show only the controls that matter for the current combination of options. */
  function renderDependentFields() {
    const rule = selectedRule();
    if (!rule) return;
    const failing = rule.fail !== null;
    el.outputCard.classList.toggle('muted', failing);
    el.outputCard.querySelectorAll('select, input, textarea, button').forEach((control) => { control.disabled = failing; });
    el.skipServer.disabled = failing;
    // Mocks have no original status to keep, so hide that choice and its divider.
    el.statusMode.options[0].hidden = rule.skipServer;
    el.statusMode.querySelector('hr').hidden = rule.skipServer;
    if (rule.skipServer && el.statusMode.value === 'keep') el.statusMode.value = '200';
    el.bodyMode.options[0].textContent = rule.skipServer ? 'Empty' : 'Keep original';
    // The number field is only for codes that are not in the list.
    const other = el.statusMode.value === 'other';
    el.statusCode.hidden = !other;
    el.statusCode.disabled = failing || !other;
    el.statusText.textContent = other && rule.status ? ResponseRules.statusText(rule.status) : '';
    const replacing = rule.body !== null;
    el.body.hidden = !replacing;
    el.format.hidden = !replacing;
    el.delay.disabled = !(rule.delayMs > 0);
    el.failReason.disabled = !failing;
    el.urlHelp.textContent = rule.isRegex
      ? 'Matches Fetch/XHR requests whose full URL matches this regular expression.'
      : 'Matches Fetch/XHR requests whose URL contains this text.';
    el.url.placeholder = rule.isRegex ? '/api/internal/content/stories_menu/$' : '/api/internal/content/stories_menu/';
  }

  function renderValidation() {
    const rule = selectedRule();
    if (!rule) return;
    const warnings = ResponseRules.warnRule(rule);
    el.bodyHint.textContent = rule.body === null ? ''
      : warnings.length > 0 ? warnings[0]
        : rule.body.trim() ? 'Valid JSON' : 'Empty body';
    el.bodyHint.classList.toggle('warning', warnings.length > 0);
    const errors = rule.enabled ? ResponseRules.validateRule(rule) : [];
    if (errors.length > 0) showErrors(errors);
    else el.errors.hidden = true;
  }

  function showErrors(errors) {
    el.errors.textContent = errors.join(' ');
    el.errors.hidden = false;
  }

  function selectRule(id) {
    selectedId = id;
    void chrome.storage.local.set({ [ResponseRules.SELECTED_RULE_KEY]: id });
    renderList();
    renderEditor();
  }

  // ---------------------------------------------------------------- activity

  function describeActivity(entry) {
    const delay = entry.delayMs > 0 ? ` · +${entry.delayMs} ms` : '';
    switch (entry.kind) {
      case 'fail': return `failed${delay}`;
      case 'mock': return `mock ${entry.to}${delay}`;
      case 'delay': return `+${entry.delayMs} ms`;
      default: {
        const status = entry.from === entry.to ? String(entry.to) : `${entry.to} ← ${entry.from}`;
        return `${status}${entry.bodyReplaced ? ' · body' : ''}${delay}`;
      }
    }
  }

  function shortUrl(url) {
    try {
      const parsed = new URL(url);
      return `${parsed.pathname}${parsed.search}`;
    } catch { return url; }
  }

  async function renderActivity() {
    if (isSettingsPage || currentTabId === null) return;
    const key = ResponseRules.ACTIVITY_KEY;
    const activity = ((await chrome.storage.session.get(key))[key] ?? {})[currentTabId] ?? { count: 0, entries: [] };
    el.activityList.replaceChildren();
    el.activityEmpty.hidden = activity.entries.length > 0;
    el.activityClear.hidden = activity.entries.length === 0;
    el.activityCount.textContent = activity.count > 0
      ? `${activity.count} since page load` : '';
    for (const entry of activity.entries) {
      const item = document.createElement('li');
      // Entries open their rule; entries of deleted rules are plain text.
      const ruleExists = state.rules.some((rule) => rule.id === entry.ruleId);
      const button = document.createElement(ruleExists ? 'button' : 'div');
      if (ruleExists) button.type = 'button';
      button.className = `activity-item ${entry.kind}${ruleExists ? ' clickable' : ''}`;
      button.title = ruleExists ? `${entry.method} ${entry.url}\nClick to edit “${entry.ruleName}”` : `${entry.method} ${entry.url}`;
      const status = document.createElement('span');
      status.className = 'activity-status';
      status.textContent = describeActivity(entry);
      const path = document.createElement('span');
      path.className = 'activity-path';
      path.textContent = `${entry.method} ${shortUrl(entry.url)}`;
      const meta = document.createElement('span');
      meta.className = 'activity-meta';
      meta.textContent = `${entry.ruleName || 'Rule'}${ruleExists ? '' : ' (rule deleted)'} · ${new Date(entry.time).toLocaleTimeString()}`;
      button.append(status, path, meta);
      if (ruleExists) {
        const open = document.createElement('span');
        open.className = 'activity-open';
        open.textContent = 'Edit rule ›';
        button.append(open);
        button.addEventListener('click', () => openRuleFromActivity(entry.ruleId));
      }
      item.append(button);
      el.activityList.append(item);
    }
  }

  /** Blue dot on Headers while the extension is on and applying header rules. */
  async function renderHeadersDot(headerState) {
    if (!el.headersTabDot) return;
    const stored = headerState ?? (await chrome.storage.local.get(HeaderProfiles.STORAGE_KEY))[HeaderProfiles.STORAGE_KEY];
    const applied = HeaderProfiles.compileRules(HeaderProfiles.normalizeState(stored)).length > 0;
    el.headersTabDot.hidden = !applied;
  }

  /** Select the rule, scroll the editor back to it and briefly highlight it. */
  function openRuleFromActivity(ruleId) {
    selectRule(ruleId);
    el.editor.scrollTo({ top: 0, behavior: 'smooth' });
    const heading = el.editor.querySelector('.editor-heading');
    const row = el.list.querySelector('.response-row.selected');
    [heading, row].forEach((node) => {
      if (!node) return;
      node.classList.remove('flash');
      void node.offsetWidth; // restart the animation on repeated clicks
      node.classList.add('flash');
    });
    row?.scrollIntoView({ block: 'nearest' });
  }

  // ----------------------------------------------------------------- actions

  function addRule() {
    const rule = ResponseRules.createRule(`Rule ${state.rules.length + 1}`);
    state.rules.push(rule);
    selectRule(rule.id);
    changed();
    el.url.focus();
  }

  function moveRule(offset) {
    const rule = selectedRule();
    const index = state.rules.indexOf(rule);
    const next = index + offset;
    if (!rule || next < 0 || next >= state.rules.length) return;
    state.rules.splice(index, 1);
    state.rules.splice(next, 0, rule);
    renderEditor();
    changed();
  }

  function duplicateRule() {
    const rule = selectedRule();
    if (!rule) return;
    const copy = { ...structuredClone(rule), id: crypto.randomUUID(), name: `${rule.name || 'Untitled rule'} copy` };
    state.rules.splice(state.rules.indexOf(rule) + 1, 0, copy);
    selectRule(copy.id);
    changed();
  }

  function deleteRule() {
    const rule = selectedRule();
    if (!rule || !window.confirm(`Delete “${rule.name || 'Untitled rule'}”?`)) return;
    const index = state.rules.indexOf(rule);
    state.rules.splice(index, 1);
    selectedId = state.rules[Math.min(index, state.rules.length - 1)]?.id ?? null;
    renderEditor();
    changed();
    void renderActivity(); // entries of the deleted rule are no longer links
  }

  /** Bind an editor control to the selected rule. */
  function bind(control, event, apply) {
    control.addEventListener(event, () => {
      const rule = selectedRule();
      if (!rule) return;
      apply(rule);
      changed();
    });
  }

  function populateOptions() {
    ResponseRules.METHODS.forEach((method) => el.method.add(new Option(method === 'ANY' ? 'Any' : method, method)));
    ResponseRules.FAIL_REASONS.forEach(([value, label]) => el.failReason.add(new Option(label, value)));
    // Keep original | 2xx | 4xx | 5xx | Other…, with a line between groups.
    el.statusMode.add(new Option('Keep original', 'keep'));
    let group = null;
    ResponseRules.COMMON_STATUSES.forEach((status) => {
      if (Math.floor(status / 100) !== group) {
        el.statusMode.append(document.createElement('hr'));
        group = Math.floor(status / 100);
      }
      el.statusMode.add(new Option(`${status} ${ResponseRules.statusText(status)}`, String(status)));
    });
    el.statusMode.append(document.createElement('hr'));
    el.statusMode.add(new Option('Other…', 'other'));
  }

  function bindControls() {
    el.tabs.forEach((tab) => tab.addEventListener('click', () => showView(tab.dataset.view)));
    el.enabled.addEventListener('change', () => {
      state.enabled = el.enabled.checked;
      renderSwitch();
      void save();
    });
    el.newRule.addEventListener('click', addRule);
    el.emptyAdd.addEventListener('click', addRule);
    el.moveUp.addEventListener('click', () => moveRule(-1));
    el.moveDown.addEventListener('click', () => moveRule(1));
    el.duplicate.addEventListener('click', duplicateRule);
    el.remove.addEventListener('click', deleteRule);

    bind(el.name, 'input', (rule) => { rule.name = el.name.value; });
    bind(el.ruleEnabled, 'change', (rule) => { rule.enabled = el.ruleEnabled.checked; });
    bind(el.method, 'change', (rule) => { rule.method = el.method.value; });
    bind(el.url, 'input', (rule) => { rule.urlPattern = el.url.value; });
    bind(el.regex, 'change', (rule) => { rule.isRegex = el.regex.checked; });
    bind(el.statusMode, 'change', (rule) => {
      const value = el.statusMode.value;
      if (value === 'keep') rule.status = null;
      else if (value === 'other') {
        // Start from the code in use, so the rule keeps working while you edit it.
        rule.status = Number(el.statusCode.value) || rule.status || (rule.skipServer ? 200 : 0);
        el.statusCode.value = rule.status ? String(rule.status) : '';
        queueMicrotask(() => el.statusCode.select());
      } else {
        rule.status = Number(value);
        el.statusCode.value = '';
      }
    });
    bind(el.statusCode, 'input', (rule) => { rule.status = Number(el.statusCode.value) || 0; });
    bind(el.bodyMode, 'change', (rule) => {
      if (el.bodyMode.value === 'keep') {
        bodyDrafts.set(rule.id, rule.body ?? '');
        rule.body = null;
      } else {
        rule.body = bodyDrafts.get(rule.id) ?? (el.body.value || '{\n  \n}');
        el.body.value = rule.body;
        queueMicrotask(() => el.body.focus());
      }
    });
    bind(el.body, 'input', (rule) => { rule.body = el.body.value; });
    el.format.addEventListener('click', () => {
      const rule = selectedRule();
      if (!rule || rule.body === null) return;
      try {
        rule.body = JSON.stringify(JSON.parse(rule.body), null, 2);
        el.body.value = rule.body;
        changed();
      } catch {
        el.bodyHint.textContent = 'Can’t format: the body is not valid JSON.';
        el.bodyHint.classList.add('warning');
      }
    });
    bind(el.skipServer, 'change', (rule) => {
      // An unset status means 200 for a mock and Keep original otherwise, so a
      // code you picked yourself survives toggling this.
      rule.skipServer = el.skipServer.checked;
      el.statusMode.value = statusModeFor(rule);
    });
    bind(el.delayEnabled, 'change', (rule) => {
      rule.delayMs = el.delayEnabled.checked ? (Number(el.delay.value) || 1000) : 0;
      el.delay.value = String(rule.delayMs || el.delay.value || 1000);
    });
    bind(el.delay, 'input', (rule) => {
      if (el.delayEnabled.checked) rule.delayMs = Math.max(0, Number(el.delay.value) || 0);
    });
    bind(el.failEnabled, 'change', (rule) => { rule.fail = el.failEnabled.checked ? el.failReason.value : null; });
    bind(el.failReason, 'change', (rule) => { if (rule.fail) rule.fail = el.failReason.value; });
    el.activityClear.addEventListener('click', () => {
      void chrome.runtime.sendMessage({ type: 'clearResponseActivity', tabId: currentTabId });
    });
  }

  // ------------------------------------------------------------------- start

  async function initialize() {
    populateOptions();
    bindControls();
    const stored = await chrome.storage.local.get([ResponseRules.VIEW_KEY, ResponseRules.SELECTED_RULE_KEY]);
    state = await ResponseRules.loadState();
    selectedId = state.rules.some((rule) => rule.id === stored[ResponseRules.SELECTED_RULE_KEY])
      ? stored[ResponseRules.SELECTED_RULE_KEY]
      : state.rules[0]?.id ?? null;
    showView(stored[ResponseRules.VIEW_KEY] === 'responses' ? 'responses' : 'headers');
    renderSwitch();
    renderList();
    renderEditor();
    await renderHeadersDot();

    if (isSettingsPage) {
      el.activity.hidden = true;
    } else {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      currentTabId = tab?.id ?? null;
      await renderActivity();
    }

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && changes[ResponseRules.ACTIVITY_KEY]) void renderActivity();
      if (area === 'local' && changes[HeaderProfiles.STORAGE_KEY]) void renderHeadersDot(changes[HeaderProfiles.STORAGE_KEY].newValue);
      // The worker turns Responses off when "Cancel" is clicked on Chrome's
      // debugging bar; another open editor can also change the rules.
      if (area === 'local' && changes[ResponseRules.STORAGE_KEY]) {
        const incoming = ResponseRules.normalizeState(changes[ResponseRules.STORAGE_KEY].newValue);
        if (JSON.stringify(incoming) === JSON.stringify(ResponseRules.normalizeState(state))) return;
        const editing = document.activeElement && el.editor.contains(document.activeElement);
        state.enabled = incoming.enabled;
        if (!editing) {
          state = incoming;
          if (!state.rules.some((rule) => rule.id === selectedId)) selectedId = state.rules[0]?.id ?? null;
          renderList();
          renderEditor();
          void renderActivity();
        }
        renderSwitch();
      }
    });
  }

  globalThis.CrunchrResponsesUI = {
    exportState: () => ResponseRules.normalizeState(state),
    /** Merge copies of imported rules, or replace all rules (switched off). */
    importState: async (imported, mode) => {
      const incoming = ResponseRules.normalizeState(imported);
      if (mode === 'merge') {
        state.rules.push(...incoming.rules.map((rule) => ({ ...rule, id: crypto.randomUUID() })));
      } else {
        state = { ...incoming, enabled: false };
      }
      selectedId = state.rules[0]?.id ?? null;
      await ResponseRules.saveState(state);
      renderSwitch();
      renderList();
      renderEditor();
      void renderActivity();
      return incoming.rules.length;
    },
  };

  void initialize();
})();
