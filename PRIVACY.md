# Privacy Policy for Crunchr Toolkit (formerly CrunchrHeader)

**Effective date:** December 9, 2026  
**Developer:** Wouter Sondagh  
**Privacy contact:** crunchrheader@sondagh.net

Crunchr Toolkit is a Chrome extension for creating and applying user-configured HTTP request and response header profiles to selected websites, and for modifying, mocking, delaying or failing API responses with user-configured response rules.

## Information Crunchr Toolkit stores

Crunchr Toolkit stores the settings you create in Chrome's local extension storage. These settings can include profile names, header names and values, URL filters, excluded domains, response rules (names, URL patterns, HTTP methods, status codes, response bodies, delays and failure types), and whether the extension, a profile or response rules are enabled. Header values may contain authentication information if you choose to enter it.

The extension uses these settings only to apply the header and response changes you configure, to display and manage your profiles and response rules, and to import or export your settings at your request.

## How information is used and transmitted

Your settings are stored locally in your Chrome profile. Crunchr Toolkit does not send your settings, or any request or response it handles, to the developer or to a developer-controlled server. The extension does not include analytics, advertising, or remote reporting code.

When you enable a profile, Chrome applies its rules to requests matching the URL filters you configured. Request-header values in those rules are sent by your browser to the matching websites as part of those requests. Response-header rules modify matching responses in your browser. The websites that receive your requests handle them under their own privacy policies. Responses served by a mock rule ("Don't call the server") are created in your browser and are never sent to a website.

## Response rules and the debugger permission

Response rules use Chrome's `debugger` permission. While Response rules are switched on and at least one rule is active, Crunchr Toolkit attaches Chrome's debugger to your open tabs and Chrome shows its "is debugging this browser" bar. The extension only pauses requests whose URL can match one of your rules; a rule that uses a regular expression can match any URL, and a mock rule also pauses other request types to its URL so it can answer CORS preflights. Only Fetch and XHR requests (and CORS preflights for mocks) are changed; everything else continues unmodified. It reads the method and URL of those requests to find a matching rule and, when a rule changes a response, reads that response so it can return the modified version to the page. Response bodies are not stored. For each modified request, the method, URL, rule name, status codes and time are kept in Chrome's session storage to show recent activity in the popup; this list is cleared when the tab closes or Chrome restarts. None of this data leaves your browser. Switch Responses off, or choose Cancel on Chrome's debugging bar, to detach the debugger.

Crunchr Toolkit requests website access through Chrome only when needed to apply a profile. You can grant or deny that access in Chrome. If you export your settings, the extension creates a JSON file on your device containing your profiles and response rules; the file may include sensitive header values and response bodies. You choose where to save and whether to share that file.

## Sharing

The developer does not sell, share, or receive your settings or the requests and responses the extension handles. The extension does not transmit them to third parties. As described above, websites you configure may receive request-header values when Chrome sends matching requests. Chrome itself processes extension storage, permissions, and network requests as part of providing the browser; Chrome's own data practices are described in Google's privacy documentation.

## Your choices and control

You can view, change, or delete profiles and response rules in the extension. You can switch Headers or Responses off at any time, revoke its website access in Chrome, or remove the extension. Removing the extension deletes its stored settings. Exported JSON files are separate copies; delete them wherever you saved them if you no longer want to keep them.

## Security

Your settings remain in Chrome's local extension storage unless you export them. Protect access to your device and Chrome profile. Treat exported JSON files as sensitive if they contain credentials or other secrets.

## Changes and contact

If Crunchr Toolkit's data practices change, this policy will be updated before the changed practices take effect. For privacy questions, contact crunchrheader@sondagh.net.

## Chrome Web Store Limited Use

The use of information handled by Crunchr Toolkit complies with the Chrome Web Store User Data Policy, including the Limited Use requirements. Crunchr Toolkit uses profile and request information only to provide its disclosed purpose of applying user-configured HTTP header and response rules.
