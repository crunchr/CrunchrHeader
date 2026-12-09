/**
 * Response rules: data model, validation and request matching shared by the
 * popup, the settings page and the service worker. Response rules are stored
 * separately from header profiles and have their own On/Off switch.
 */
(function initializeResponseRules(globalScope) {
  'use strict';

  const STORAGE_KEY = 'responseRulesState';
  const SELECTED_RULE_KEY = 'selectedResponseRuleId';
  const ACTIVITY_KEY = 'responseActivity';
  const VIEW_KEY = 'activeView';
  const SCHEMA_VERSION = 1;
  const METHODS = ['ANY', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
  const FAIL_REASONS = [
    ['Failed', 'Network error'],
    ['TimedOut', 'Timed out'],
    ['ConnectionRefused', 'Connection refused'],
    ['InternetDisconnected', 'Offline'],
    ['Aborted', 'Aborted'],
  ];
  const COMMON_STATUSES = [200, 201, 202, 204, 400, 401, 403, 404, 409, 500, 502];
  const STATUS_TEXT = {
    200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 301: 'Moved Permanently',
    302: 'Found', 304: 'Not Modified', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden',
    404: 'Not Found', 405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict',
    410: 'Gone', 413: 'Payload Too Large', 415: 'Unsupported Media Type',
    422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error',
    501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
  };
  const MAX_DELAY_MS = 120000;
  const MAX_ACTIVITY = 20;

  /**
   * New rules start as mocks (answering 200 OK) and switched off, so a URL that
   * is still being typed never mocks real traffic. Imported rules keep their setting.
   */
  function createRule(name = 'New response rule') {
    return {
      id: crypto.randomUUID(),
      enabled: false,
      name,
      method: 'ANY',
      urlPattern: '',
      isRegex: false,
      status: null,
      body: null,
      skipServer: true,
      delayMs: 0,
      fail: null,
    };
  }

  function createDefaultState() {
    return { schemaVersion: SCHEMA_VERSION, enabled: false, rules: [] };
  }

  function normalizeRule(rule) {
    const status = Number(rule?.status);
    const delayMs = Number(rule?.delayMs);
    return {
      id: typeof rule?.id === 'string' ? rule.id : crypto.randomUUID(),
      enabled: rule?.enabled !== false,
      name: typeof rule?.name === 'string' ? rule.name : 'Response rule',
      method: METHODS.includes(rule?.method) ? rule.method : 'ANY',
      urlPattern: typeof rule?.urlPattern === 'string' ? rule.urlPattern : '',
      isRegex: rule?.isRegex === true,
      // Out-of-range values are kept so the editor can show what is wrong.
      status: rule?.status === null || rule?.status === undefined || rule?.status === '' || !Number.isFinite(status)
        ? null : Math.trunc(status),
      body: typeof rule?.body === 'string' ? rule.body : null,
      skipServer: rule?.skipServer === true,
      delayMs: Number.isFinite(delayMs) && delayMs > 0 ? Math.trunc(delayMs) : 0,
      fail: FAIL_REASONS.some(([value]) => value === rule?.fail) ? rule.fail : null,
    };
  }

  function normalizeState(state) {
    if (!state || !Array.isArray(state.rules)) return createDefaultState();
    return {
      schemaVersion: SCHEMA_VERSION,
      enabled: state.enabled === true,
      rules: state.rules.map(normalizeRule),
    };
  }

  async function loadState() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return normalizeState(result[STORAGE_KEY]);
  }

  async function saveState(state) {
    const normalized = normalizeState(state);
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
    return normalized;
  }

  /** Return blocking problems; a rule with errors is skipped, never half-applied. */
  function validateRule(rule) {
    const errors = [];
    const pattern = rule.urlPattern.trim();
    if (!pattern) errors.push('Enter a URL to match.');
    else if (rule.isRegex) {
      try { new RegExp(pattern); } catch (error) { errors.push(`The regex is invalid: ${error.message}`); }
    }
    if (!rule.fail && rule.status !== null && (rule.status < 100 || rule.status > 599)) {
      errors.push('The status code must be between 100 and 599.');
    }
    if (rule.delayMs > MAX_DELAY_MS) errors.push(`The delay can be at most ${MAX_DELAY_MS / 1000} seconds.`);
    if (!rule.fail && !rule.skipServer && rule.status === null && rule.body === null && rule.delayMs === 0) {
      errors.push('Choose what to change: status, body, delay, mock or fail.');
    }
    return errors;
  }

  /** Non-blocking hints, e.g. a body that is not valid JSON. */
  function warnRule(rule) {
    const warnings = [];
    if (!rule.fail && rule.body !== null && rule.body.trim()) {
      try { JSON.parse(rule.body); } catch { warnings.push('The body is not valid JSON. It will be sent as plain text.'); }
    }
    return warnings;
  }

  function isActive(rule) {
    return rule.enabled && validateRule(rule).length === 0;
  }

  /** True when the rule changes the real server response (response stage). */
  function modifiesResponse(rule) {
    return !rule.fail && !rule.skipServer && (rule.status !== null || rule.body !== null);
  }

  function matches(rule, method, url) {
    if (!isActive(rule)) return false;
    if (rule.method !== 'ANY' && rule.method !== String(method).toUpperCase()) return false;
    const pattern = rule.urlPattern.trim();
    if (rule.isRegex) {
      try { return new RegExp(pattern).test(url); } catch { return false; }
    }
    return url.includes(pattern);
  }

  /** The first enabled, valid rule wins, mirroring the order in the list. */
  function findRule(state, method, url) {
    if (!state.enabled) return null;
    return state.rules.find((rule) => matches(rule, method, url)) ?? null;
  }

  /** Escape a literal for a CDP Fetch urlPattern, where * and ? are wildcards. */
  function toUrlGlob(rule) {
    if (rule.isRegex) return '*';
    return `*${rule.urlPattern.trim().replace(/[\\*?]/g, (character) => `\\${character}`)}*`;
  }

  /** Build the Fetch.enable patterns so only possibly matching requests pause. */
  function fetchPatterns(state) {
    if (!state.enabled) return [];
    const patterns = new Map();
    const add = (urlPattern, resourceType, requestStage) => {
      const pattern = resourceType ? { urlPattern, resourceType, requestStage } : { urlPattern, requestStage };
      patterns.set(`${urlPattern}|${resourceType ?? 'any'}|${requestStage}`, pattern);
    };
    for (const rule of state.rules.filter(isActive)) {
      const glob = toUrlGlob(rule);
      for (const type of ['XHR', 'Fetch']) {
        if (rule.fail || rule.skipServer || rule.delayMs > 0) add(glob, type, 'Request');
        if (modifiesResponse(rule)) add(glob, type, 'Response');
      }
      // CORS preflights have no filterable resource type, so mocked endpoints
      // pause every request type; the engine ignores anything but API calls
      // and preflights. This lets mocks work while the server is offline.
      if (rule.skipServer && !rule.fail) add(glob, undefined, 'Request');
    }
    return [...patterns.values()];
  }

  function hasActiveRules(state) {
    return state.enabled && state.rules.some(isActive);
  }

  function statusText(status) {
    return STATUS_TEXT[status] ?? '';
  }

  /** A short label for the rule list: "GET · 500 · mock · 2s". */
  function describeRule(rule) {
    const parts = [rule.method === 'ANY' ? 'Any' : rule.method];
    if (rule.fail) parts.push(`fail: ${FAIL_REASONS.find(([value]) => value === rule.fail)[1].toLowerCase()}`);
    else {
      if (rule.status !== null) parts.push(String(rule.status));
      if (rule.body !== null) parts.push('body');
      if (rule.skipServer) parts.push('mock');
    }
    if (rule.delayMs > 0) parts.push(rule.delayMs >= 1000 ? `${+(rule.delayMs / 1000).toFixed(1)}s` : `${rule.delayMs}ms`);
    return parts.join(' · ');
  }

  globalScope.ResponseRules = {
    ACTIVITY_KEY,
    COMMON_STATUSES,
    FAIL_REASONS,
    MAX_ACTIVITY,
    MAX_DELAY_MS,
    METHODS,
    SCHEMA_VERSION,
    SELECTED_RULE_KEY,
    STORAGE_KEY,
    VIEW_KEY,
    createRule,
    describeRule,
    fetchPatterns,
    findRule,
    hasActiveRules,
    isActive,
    loadState,
    matches,
    modifiesResponse,
    normalizeState,
    saveState,
    statusText,
    validateRule,
    warnRule,
  };
})(globalThis);
