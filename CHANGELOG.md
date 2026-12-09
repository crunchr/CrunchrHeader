# Release notes

## 0.2.0 — 2026-12-09

- Renamed CrunchrHeader to **Crunchr Toolkit**, now that it does more than headers. Your profiles and settings are kept.
- A **What's new** page opens once after updating from 0.1.x, explaining the new name and the Responses tab.
- New **Responses** tab next to **Headers**. Response rules change the status code or body of matching Fetch/XHR requests, serve a mock without calling the server, add a delay, or make the request fail.
- Rules match on HTTP method and a URL that contains some text, or a regular expression. The first matching rule wins.
- New rules start as a 200 OK mock that is switched off; switch a rule on once its URL is complete.
- Response rules have their own On/Off switch and apply to every tab, independent of the selected header profile.
- Changes are made through Chrome's debugger, so modified responses appear in DevTools. Chrome shows its "is debugging this browser" bar while response rules are active; choosing **Cancel** there turns Responses off.
- Every modified response carries an `x-crunchr-toolkit-rule` header naming the rule. The toolbar badge counts modified responses on the current tab since the page loaded, and the popup lists the latest ones.
- JSON export and import include response rules.
- New `debugger` permission. Chrome asks you to approve it when the extension updates.

## 0.1.1 — 2026-11-03

- Removed the Save button from the popup and settings page. All edits now save automatically.
- Incomplete edits are retained when the popup closes. The last working rules remain active until the edits can be applied.
- Valid edits to the active profile apply automatically. A Grant site access button appears when additional website access is needed.
- Rapid edits keep their latest values while earlier saves finish.

Existing profiles and settings are retained when updating the installed extension.
