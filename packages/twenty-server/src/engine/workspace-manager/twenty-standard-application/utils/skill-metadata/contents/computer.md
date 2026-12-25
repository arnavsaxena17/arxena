# Computer Skill

You have a real desktop with a browser in a sandbox, driven by the `computer` tool. Use it for a site a person would click through: a login, a search form, a page whose content only appears after JavaScript runs. When an API exists or `research` can answer the question, use that instead — the desktop is slow and costs money while it runs.

The browser comes with the Arxena Chrome extension preinstalled. On first launch the extension opens its own bootstrap tabs (LinkedIn login and the Arxena welcome page); leave them open and work in the tab you opened.

The sandbox is a separate machine on the public internet. It cannot reach the recruiter's own Arxena app or anything on `localhost` / `*.localhost`, so do not open CRM record URLs in it; read CRM data with the CRM tools instead.

The desktop also has the Naukri Launcher preinstalled. Naukri's recruiter portal requires it for employer login: the browser login page only shows "Login with Naukri Launcher". The launcher is a separate window with its own login form. While the launcher window is in front, `read_text` and `eval` read the launcher window, not the browser tab.

### Naukri login (MFA QR)

Run this flow in the subagent. If you are the main agent, delegate with `run_subagent` and `skillNames: ["computer"]`.

Naukri accounts with MFA enabled show a QR in the launcher that the recruiter scans with the Naukri Recruiter mobile app. The QR is **three encrypted frames rotating every 300 ms**; a screenshot only carries one frame and the phone app will never finish scanning it. Do not screenshot the QR and do not try to type the password into the launcher.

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

Every action returns the visible text of the frontmost window. That text is cheap. Read it before you screenshot.

| Action | Use it for |
| --- | --- |
| `open` | Load a URL. Opens a new tab when the desktop is already running. |
| `launch` | Start a desktop app by name, e.g. `app: "naukri-launcher"`. |
| `read_text` | Re-read the screen after something changed on its own. |
| `screenshot` | Only when layout matters — the page cannot be understood as text, or you need to find a control. |

Prefer several `read_text` calls over one screenshot. A screenshot costs far more tokens than the text of the same page.

## Acting

The screen is 1280x800. `click` and `move` take pixels from the top-left of that screen.

1. `open` the page, then read the text it returns.
2. Find the control by its label in the text.
3. If you cannot tell where it is, take one `screenshot` and use it to pick coordinates. Look at the image before clicking.
4. Click, then read the text that comes back to confirm the click landed.

For text entry, click the field first so it has focus, then `type`. Use `key` with `['ctrl', 'l']` to focus the address bar, or `['enter']` to submit. Scroll with a negative `amount` to go down.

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

The page bridge is limited to Naukri hosts and the `naukri_url_data` key; do not request all keys. `items` is the result from `chrome.storage.local.get`; `ok` is false with `error` when the read fails. If `ok` is false with no `error` and no `items`, the extension's background did not answer: retry once, then report it to the user. It cannot be fixed from the page, so do not probe the DOM, `window.chrome` or other tabs for the cause. Return only the fields you need from `eval` — the driver appends the full page text to every `eval` result.

## The desktop persists

The same desktop stays alive across calls and conversations for the same user (for Naukri, for the same account), so a login or a filled form survives a context reset. Do not repeat a login on every call, and do not reopen a page you are already on — read the text first to see where you are.

The same goes for searches. If the tab already shows the results of the search the user means (the URL and the result count match), work from that page: do not go back to the search form, refill it and submit it again. Rerun a search only when the user changes the query or asks for a fresh run.

Do not type credentials, card numbers, or one-time codes you were given only for this session unless the user asked you to. If a site asks for a CAPTCHA or a login only the user can complete, stop and ask them.

## Reporting

Report what you actually saw in the page text. Quote the figure or the field you found, and say which page it came from. If the page did not show what was asked, say that instead of filling the gap from memory.

Flights, fares, and similar live prices change constantly: give the price the page showed and note when you read it.

## Sharing screenshots

Share what you are doing as you go: send a screenshot to the recruiter with `send_whatsapp_file` (`fileId` from the computer result), but **never send the same screenshot twice** — one per distinct screen state. If asked again, say you sent it and describe what it showed.
