'use strict';

/**
 * Opens the What's new page once, after Chrome updates the extension from a
 * version older than WHATS_NEW_VERSION. Fresh installs and reloads of the same
 * version do not open it. Bump WHATS_NEW_VERSION when a release has news.
 */
const Updates = (() => {
  const WHATS_NEW_VERSION = '0.2.0';

  /** Compare dotted versions numerically: is a older than b? */
  function isOlderVersion(a, b) {
    const left = String(a).split('.').map(Number);
    const right = String(b).split('.').map(Number);
    for (let index = 0; index < Math.max(left.length, right.length); index++) {
      const difference = (left[index] || 0) - (right[index] || 0);
      if (difference !== 0) return difference < 0;
    }
    return false;
  }

  function shouldShowWhatsNew({ reason, previousVersion }) {
    return reason === 'update' && Boolean(previousVersion) && isOlderVersion(previousVersion, WHATS_NEW_VERSION);
  }

  function start() {
    chrome.runtime.onInstalled.addListener((details) => {
      if (shouldShowWhatsNew(details)) {
        void chrome.tabs.create({ url: chrome.runtime.getURL('whats-new.html') });
      }
    });
  }

  return { WHATS_NEW_VERSION, isOlderVersion, shouldShowWhatsNew, start };
})();

if (globalThis.chrome?.runtime?.onInstalled) Updates.start();
