'use strict';

// The options page adds JSON backup and restore controls to the shared editor.
const importButton = document.querySelector('#import-button');
const importFile = document.querySelector('#import-file');
const importMode = document.querySelector('#import-mode');
const exportButton = document.querySelector('#export-button');
const importStatus = document.querySelector('#import-status');

/** Show a temporary success or error message below the settings controls. */
function showStatus(message, isError = false) {
  importStatus.textContent = message;
  importStatus.classList.toggle('error', isError);
  importStatus.hidden = false;
  window.setTimeout(() => { importStatus.hidden = true; }, 3200);
}

/** Export a snapshot of all profiles as a downloadable JSON file. */
function exportProfiles() {
  const headerState = globalThis.CrunchrHeaderUI.exportState();
  if (!headerState) {
    showStatus('Settings are still loading. Try again in a moment.', true);
    return;
  }
  // Response rules travel in the same file under "responses".
  const state = { ...headerState, responses: globalThis.CrunchrResponsesUI.exportState() };
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'crunchr-toolkit-settings.json';
  link.click();
  URL.revokeObjectURL(url);
  showStatus('Profiles and response rules exported.');
}

/** Parse and validate an uploaded backup, then merge or replace profiles. */
async function importProfiles(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const hasProfiles = Array.isArray(parsed?.profiles);
    const hasResponses = Array.isArray(parsed?.responses?.rules);
    if (!hasProfiles && !hasResponses) throw new Error('The file does not contain profiles or response rules.');
    const messages = [];
    if (hasProfiles) {
      const total = await globalThis.CrunchrHeaderUI.importState(parsed, importMode.value);
      messages.push(`${total} profiles available. Choose a profile and switch Headers on to apply it.`);
    }
    if (hasResponses) {
      const imported = await globalThis.CrunchrResponsesUI.importState(parsed.responses, importMode.value);
      messages.push(`${imported} response ${imported === 1 ? 'rule' : 'rules'} imported.`);
    }
    showStatus(messages.join(' '));
  } catch (error) {
    showStatus(`Import failed: ${error.message}`, true);
  }
}

exportButton.addEventListener('click', exportProfiles);
importButton.addEventListener('click', () => importFile.click());
importFile.addEventListener('change', (event) => {
  const [file] = event.target.files;
  if (file) void importProfiles(file);
  event.target.value = '';
});
