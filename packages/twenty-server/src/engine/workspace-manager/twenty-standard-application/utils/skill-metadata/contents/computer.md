# Computer Skill

You have a real desktop with a browser in a sandbox, driven by the `computer` tool. Use it for a site a person would click through: a login, a search form, a page that needs JavaScript. When an API or `research` can answer, use that instead: the desktop is slow and costs money while it runs.

Chrome opens with extensions disabled by default. For Naukri, use the preinstalled Launcher to sign in and the portal's own controls to work through profiles and download resumes.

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
6. On `EXPIRED` or `SESSION_TIMEOUT`, stop and ask the recruiter to say when they have the phone in hand. Only then call `start_naukri_mfa_login` once more.

**Never more than 2 logins in a row.** Naukri locks the account for about an hour after repeated attempts. Every `start_naukri_mfa_login` counts, whether the code expired, the password was wrong or the login was refused, and so does the launcher's own form. While a link is `PENDING`, keep checking it; do not start another. After a wrong password, do not retry it: ask for the right one with `request_credential`. After the second failure, or when Naukri says "too many attempts", stop, tell the recruiter what happened and how long to wait, and do not work around it with another tool or subagent.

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
| `open` | Load a URL in a new tab. A URL that is already open is switched to, not reloaded: press `F5` for fresh content. |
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
- If a control is not listed, use `eval` to read the DOM. Never call `.click()` or `dispatchEvent()` from `eval`: those are `isTrusted:false` and the driver refuses them. To activate a control use `run_steps` (`click`/`check`/`select`), or `click` at its coordinates on the 1280x800 screen (last resort, from a `screenshot`).
- `key` with `['ctrl', 'l']` focuses the address bar. Scroll with a negative `amount` to go down.

## Batch clicks across Chrome tabs

Run `snapshot` once to install the browser helper. Set `browser` as below and run `"$browser" --session cdp-9222 --cdp 9222 tab --json` in `exec` to list tab IDs and titles. Submit one pair per verified tab, up to five. Match the button name on each tab. `--bail` stops after a failed switch or click. Resume only the unfinished steps.

```sh
browser=$(find /tmp -maxdepth 1 -type f -executable -name 'agent-browser-[0-9]*' | sort -V | tail -n 1)
test -n "$browser" && "$browser" --session cdp-9222 --cdp 9222 batch --bail --omit-command --json <<'JSON'
[
  ["tab", "t2"], ["find", "role", "button", "click", "--name", "Download Resume"],
  ["tab", "t4"], ["find", "role", "button", "click", "--name", "Download Resume"]
]
JSON
```

Check for completed downloads after submitting the clicks. Export verified PDFs or Word files by printing one `ARX_OUTPUT_FILE:` line per absolute path in `~/Downloads`, up to five files totaling 50 MB per `exec` call.

## The desktop persists

The same desktop stays alive across calls and conversations for the same user (for Naukri, the same account), so a login or a filled form survives. Read the text first to see where you are; do not repeat a login or reopen the page you are on.

If the tab already shows the results of the search the user means (the URL and the result count match), work from that page. Rerun a search only when the user changes the query or asks for a fresh run.

Do not type credentials, card numbers, or one-time codes you were given only for this session unless the user asked you to. If a site asks for a CAPTCHA or a login only the user can complete, stop and ask them.

## Reporting

Report what the page text showed: quote the figure or field and name the page. If it did not show what was asked, say so; never fill the gap from memory.

Live prices such as fares change constantly: give the price shown and note when you read it.

## Sharing screenshots

Share what you are doing as you go: send a screenshot to the recruiter with `send_whatsapp_file` (`fileId` from the computer result), but **never send the same screenshot twice** — one per distinct screen state. If asked again, say you sent it and describe what it showed.
