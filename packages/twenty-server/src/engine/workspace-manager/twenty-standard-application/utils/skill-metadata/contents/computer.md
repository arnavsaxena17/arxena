# Computer Skill

You have a real desktop with a browser in a sandbox, driven by the `computer` tool. Use it for a site a person would click through: a login, a search form, a page whose content only appears after JavaScript runs. When an API exists or `research` can answer the question, use that instead — the desktop is slow and costs money while it runs.

The browser comes with the Arxena Chrome extension preinstalled. On first launch the extension opens its own bootstrap tabs (LinkedIn login and the Arxena welcome page); leave them open and work in the tab you opened.

The desktop also has the Naukri Launcher preinstalled. Naukri's recruiter portal requires it for employer login: the browser login page only shows "Login with Naukri Launcher". Use `launch` with `app: "naukri-launcher"` to start it. The launcher is a separate window with its own login form (email, password, then a 6-digit OTP the user receives on their phone). While the launcher window is in front, `read_text` and `eval` read the launcher window, not the browser tab. After the OTP the launcher opens the logged-in recruiter portal in Chrome; the browser tab is then the one to work in.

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

## The desktop persists

The same desktop stays alive across calls in a conversation, so a login or a filled form survives between calls. Do not repeat a login on every call, and do not reopen a page you are already on — read the text first to see where you are.

Do not type credentials, card numbers, or one-time codes you were given only for this session unless the user asked you to. If a site asks for a CAPTCHA or a login only the user can complete, stop and ask them.

## Reporting

Report what you actually saw in the page text. Quote the figure or the field you found, and say which page it came from. If the page did not show what was asked, say that instead of filling the gap from memory.

Flights, fares, and similar live prices change constantly: give the price the page showed and note when you read it.
