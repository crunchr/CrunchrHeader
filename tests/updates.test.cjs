const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

function load(chrome) {
  const context = vm.createContext({ chrome });
  vm.runInContext(readFileSync(join(__dirname, '..', 'updates.js'), 'utf8'), context);
  return { Updates: vm.runInContext('Updates', context) };
}

test('compares versions numerically', () => {
  const { Updates } = load(undefined);
  assert.equal(Updates.isOlderVersion('0.1.1', '0.2.0'), true);
  assert.equal(Updates.isOlderVersion('0.2.0', '0.2.0'), false);
  assert.equal(Updates.isOlderVersion('0.10.0', '0.2.0'), false);
  assert.equal(Updates.isOlderVersion('0.2', '0.2.0'), false);
  assert.equal(Updates.isOlderVersion('0.1.9.9', '0.2.0'), true);
});

test('opens the What\'s new page only after updating from an older version', async () => {
  let listener;
  const opened = [];
  const chrome = {
    runtime: {
      onInstalled: { addListener: (handler) => { listener = handler; } },
      getURL: (path) => `chrome-extension://id/${path}`,
    },
    tabs: { create: async ({ url }) => { opened.push(url); } },
  };
  load(chrome);
  listener({ reason: 'install' });
  listener({ reason: 'update', previousVersion: '0.2.0' }); // reloading the same version
  listener({ reason: 'chrome_update', previousVersion: '0.1.1' });
  assert.deepEqual(opened, []);
  listener({ reason: 'update', previousVersion: '0.1.1' });
  assert.deepEqual(opened, ['chrome-extension://id/whats-new.html']);
});
