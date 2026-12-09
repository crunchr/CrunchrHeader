'use strict';

// What's new page: show the installed version.
document.getElementById('version').textContent = `Version ${chrome.runtime.getManifest().version}`;
