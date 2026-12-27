# Computer Skill

You have a real desktop with a browser in a sandbox, driven by the `computer` tool. Use it for a site a person would click through: a login, a search form, a page that needs JavaScript. When an API or `research` can answer, use that instead: the desktop is slow and costs money while it runs.

The browser has the Arxena Chrome extension. On first launch it opens its own tabs (LinkedIn login, Arxena welcome page); leave them open and work in the tab you opened.

The sandbox cannot reach the recruiter's own Arxena app or anything on `localhost`: never open CRM record URLs in it; read CRM data with the CRM tools.

Naukri's recruiter portal only accepts logins through the preinstalled Naukri Launcher, a separate window with its own login form. While it is in front, `read_text` and `eval` read the launcher, not the browser tab.

### Naukri login (MFA QR)

Run this flow in the subagent. If you are the main agent, delegate with `run_subagent` and `skillNames: ["computer"]`.

Accounts with MFA show a QR in the launcher that the recruiter scans with the Naukri Recruiter app. The QR is **three frames rotating every 300 ms**, so a screenshot of it can never be scanned. Do not screenshot the QR or type the password into the launcher.

1. Make sure the recruiter has stored the Naukri login in the vault (`list_credentials` with `service: "naukri"`; if missing, `request_credential`).
2. Call `start_naukri_mfa_login` with the `credentialId`. It performs the launcher desktop login server-side and returns `{ scanUrl, shareToken, expiresAt }`.
3. Send the full `scanUrl` to the recruiter with `notify_recruiter` immediately. They open it on their phone and scan with the Naukri Recruiter app logged in as the same account. If notification is unavailable, return the link and pending status to the parent immediately so it can relay the link and resume this run.
4. Call `check_naukri_mfa_login` (with the `shareToken`, or no argument to use the latest session in this conversation). It waits up to 20 s and returns `PENDING`, `SUCCESS`, or an expiry error.
5. On `SUCCESS` the tool opens the logged-in recruiter portal in the sandbox Chrome. Work in that browser tab from then on.
6. On `EXPIRED` or `SESSION_TIMEOUT`, call `start_naukri_mfa_login` again for a fresh code.

### Several Naukri accounts

Each stored Naukri login has its own desktop, so several can stay signed in. An account's id is its `credentialId`; `list_credentials` also shows `selectedForThisChat` and `signedInAt`.

- Several stored and none chosen: **ask the recruiter which to use**, never pick. Each spends its own credits.
- The chat stays on the last account you named (`credentialId` on `start_naukri_mfa_login`, `naukriAccountId` elsewhere). Using two at once: name it on every call, and pass `shareToken` to `check_naukri_mfa_login`.
- To add one: `request_credential` with `service: "naukri"` and a distinct label. Its QR is scanned with that same account's app.

Accounts that use a 6-digit OTP instead of the app QR come back as `otp_required`; the QR flow cannot complete those.

## Reading the screen

Every action returns the frontmost window's text. Read it before you screenshot.

| Action | Use it for |
| --- | --- |
| `open` | Load a URL. Opens a new tab when the desktop is already running. |
| `launch` | Start a desktop app by name, e.g. `app: "naukri-launcher"`. |
| `snapshot` | List the page's controls. `selector` limits it to one part of a big page. |
| `read_text` | Re-read the screen after something changed on its own. |
| `screenshot` | Only when text is not enough, or to find a control. |

A screenshot costs far more tokens than several `read_text` calls.

## Acting

Each call costs a full turn, so do as much as you know in one.

1. `open` the page, then `snapshot`: it lists the fields, buttons and options, each with a ref such as `@e3`.
2. Put every step you can already decide into one `run_steps` call: fill several fields, pick options, click, then `wait_for_text` for what should appear.
3. Read the step report and the new list of controls that come back. Refs change when the page does: use the newest ones.

- A suggestion list (skills, city) appears only after typing: `type`, `wait_for` or `wait_ms` 800, `click` the option as `text=…`, then read back that it was added.
- When a step fails, the ones after it did not run. Fix that step and send the rest; do not repeat the ones that worked.
- Submitting something public or paid goes in its own call, after you have checked the values on the page.
- If a control is not listed, use `eval`. `click` and `move` take pixels on the 1280x800 screen: last resort, from a `screenshot`.
- `key` with `['ctrl', 'l']` focuses the address bar. Scroll with a negative `amount` to go down.

## Reading extension storage from the page

`eval` runs in the page's main world, so it cannot call `chrome.storage.local` or `chrome.runtime.sendMessage` directly. The Arxena extension content script bridges `window.postMessage` to the background:

1. On a Naukri page, page `eval` posts `{ type: 'ARX::GET_STORAGE', requestId, keys: ['naukri_url_data'] }` with `window.postMessage(msg, window.location.origin)`.
2. The content script reads only `naukri_url_data` from `chrome.storage.local` and posts `{ type: 'ARX::GET_STORAGE_RESULT', requestId, ok, items, error }` back to the page.

```js
await new Promise((resolve) => {
  const requestId = 'req-' + Date.now();
  const onMessage = (event) => {
    if (event.source !== window) return;
    if (event.data?.type !== 'ARX::GET_STORAGE_RESULT' || event.data.requestId !== requestId) return;
    window.removeEventListener('message', onMessage);
    resolve(event.data);
  };
  window.addEventListener('message', onMessage);
  window.postMessage({ type: 'ARX::GET_STORAGE', requestId, keys: ['naukri_url_data'] }, window.location.origin);
});
```

The page bridge is limited to Naukri hosts and the `naukri_url_data` key; do not request all keys. `items` is the result from `chrome.storage.local.get`; `ok` is false with `error` when the read fails. If `ok` is false with neither, the extension did not answer: retry once, then report it. It cannot be fixed from the page, so do not probe the DOM, `window.chrome` or other tabs. Return only the fields you need from `eval` — the driver appends the full page text to every `eval` result.

## The desktop persists

The same desktop stays alive across calls and conversations for the same user (for Naukri, the same account), so a login or a filled form survives. Read the text first to see where you are; do not repeat a login or reopen the page you are on.

If the tab already shows the results of the search the user means (the URL and the result count match), work from that page. Rerun a search only when the user changes the query or asks for a fresh run.

Do not type credentials, card numbers, or one-time codes you were given only for this session unless the user asked you to. If a site asks for a CAPTCHA or a login only the user can complete, stop and ask them.

## Reporting

Report what the page text showed: quote the figure or field and name the page. If it did not show what was asked, say so; never fill the gap from memory.

Live prices such as fares change constantly: give the price shown and note when you read it.

## Sharing screenshots

Share what you are doing as you go: send a screenshot to the recruiter with `send_whatsapp_file` (`fileId` from the computer result), but **never send the same screenshot twice** — one per distinct screen state. If asked again, say you sent it and describe what it showed.
