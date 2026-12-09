'use strict';

// Header profiles (declarativeNetRequest) and response rules (debugger) run in
// the same service worker but keep separate state and storage keys. updates.js
// opens the What's new page after an update.
importScripts('background.js', 'responses-shared.js', 'responses.js', 'updates.js');
