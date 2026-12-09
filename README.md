# Crunchr Toolkit

A standalone Chrome Manifest V3 extension for testing Crunchr. **Headers** applies reusable request and response HTTP-header profiles. **Responses** changes, mocks, delays or fails API responses.

## What it does

- Keeps the selected profile while a clear **On/Off** switch controls whether it is applied.
- Modifies request or response headers with `set`, `append`, and `remove` operations.
- Lets every rule target its own Chrome URL filters and excluded domains. Rules apply to every request type matching the URL scope.
- Stores profiles locally, with duplication, reordering, JSON export, and merge-or-replace import.
- Saves every edit automatically in both the popup and settings page, including incomplete entries. Valid changes to the active profile apply immediately; incomplete edits keep the last working rules until corrected.
- Requests website access only when a profile is activated or an active profile adds a new scope.

If an edit needs additional website access, it is saved automatically and **Grant site access** appears so you can allow Chrome to apply it.

Chrome restricts request-header `append` to a fixed allowlist. The editor prevents unsupported request appends; response appends are supported by Chrome's declarative rules engine.

## Responses

Open the **Responses** tab in the popup or **Full settings**. Add a rule, then choose what it does. New rules start switched **off**, so a URL you are still typing never changes real traffic; switch the rule on when it's ready.

The settings:

| Setting | What it does |
| --- | --- |
| **Match** | HTTP method (or Any) and text the request URL must contain. Turn on `.*` to use a regular expression instead. Only Fetch/XHR requests are matched. |
| **Status** | Keep the original status code, pick a common one (200, 201, 202, 204, 400, 401, 403, 404, 409, 500, 502), or choose **Other…** to type any code. |
| **Body** | Keep the original body or replace it. **Format JSON** tidies JSON bodies. |
| **Don't call the server** | Serve the status and body directly without contacting the API. CORS preflights for the endpoint are answered too. On by default for new rules, answering 200 OK. |
| **Delay** | Wait the given number of milliseconds before the request continues. |
| **Fail request** | Fail the request as a network error, timeout, refused connection, offline or abort. |

The first enabled rule that matches a request wins; reorder rules with ↑ and ↓. A rule with missing or invalid settings is saved but not applied until it is fixed.

Response rules apply to every tab while the **Responses** switch is on, independent of the header profile. They use Chrome's debugger, so:

- Modified responses appear in DevTools' Network panel, including an `x-crunchr-toolkit-rule` header naming the rule that changed them.
- Chrome shows **"Crunchr Toolkit started debugging this browser"** while rules are active. That bar is your reminder that responses are not real. Choosing **Cancel** turns Responses off.
- The toolbar badge turns orange and counts modified responses on the current tab since the page loaded. **Activity on this tab** in the popup lists the latest 20; hover an entry and click **Edit rule ›** to jump to its rule.

## What's new page

After Chrome updates the extension from an older version, `whats-new.html` opens once in a new tab. Fresh installs and reloading the same version don't open it. `updates.js` decides when: bump `WHATS_NEW_VERSION` there, and update the page and its images in `whats-new/`, for a future release with news.

## Install for development

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode**.
3. Select **Load unpacked**.
4. Choose this `chrome-header-profiles` folder.
5. Pin **Crunchr Toolkit**, then open it from the toolbar.

The extension starts with an inactive Development profile, so it does not alter traffic until you enable and apply a completed rule.

Run the tests with `node --test tests/*.cjs` (Node.js 18 or newer).

## URL filters

Rules use Chrome declarativeNetRequest `urlFilter` syntax. Put one filter per line.

| Filter | Matches |
| --- | --- |
| `*` | Every HTTP or HTTPS request for which access is granted |
| `||example.com/` | `example.com` and its subdomains |
| `|https://api.example.com/` | URLs starting with that API origin |
| `example.com/v2/` | URLs containing the supplied text |

Each enabled rule applies to every request type matching its URL filter, including page navigations, scripts, images, and Fetch/XHR requests.

## Notes

- The topmost rule has the highest Chrome priority when rules overlap.
- Only the active profile is compiled into Chrome dynamic rules, keeping inactive profiles inert.
- Browser cache and responses generated directly by a site service worker may not be affected by declarative network rules.
- Response rules do not apply to requests served from the browser cache without a network request, to page navigations, or to scripts, images and other non-API resources.
- Header values can contain credentials. They remain in Chrome local extension storage and are included in JSON exports, so protect exported files.
