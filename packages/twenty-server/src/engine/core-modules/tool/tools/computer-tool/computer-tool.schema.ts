import { z } from 'zod';

export const ComputerToolInputZodSchema = z.object({
  action: z
    .enum([
      'open',
      'click',
      'move',
      'type',
      'key',
      'scroll',
      'read_text',
      'screenshot',
      'wait',
      'exec',
      'eval',
      'launch',
      'fill_credential',
    ])
    .describe(
      'What to do on the desktop. read_text returns the visible text of the frontmost window and costs far fewer tokens than screenshot, so read before you screenshot. eval runs JavaScript in the page and is far more reliable than guessing click coordinates; prefer it for finding and clicking elements. exec runs a shell command in the sandbox, for installing software or inspecting files.',
    ),
  url: z
    .string()
    .optional()
    .describe('Required for action=open. The full URL to load.'),
  x: z
    .number()
    .optional()
    .describe(
      'Required for click and move. Horizontal pixel, measured from the left of a 1280x800 screen.',
    ),
  y: z
    .number()
    .optional()
    .describe(
      'Required for click and move. Vertical pixel, measured from the top of a 1280x800 screen.',
    ),
  text: z
    .string()
    .optional()
    .describe('Required for action=type. Text to type at the current focus.'),
  keys: z
    .array(z.string())
    .optional()
    .describe(
      "Required for action=key. Key names or a combination, e.g. ['ctrl', 'l'] or ['enter'].",
    ),
  amount: z
    .number()
    .optional()
    .describe('For action=scroll. Positive scrolls up, negative scrolls down.'),
  durationMs: z
    .number()
    .optional()
    .describe('For action=wait. Milliseconds to pause, capped at 30000.'),
  command: z
    .string()
    .optional()
    .describe(
      'Required for action=exec. A shell command to run inside the sandbox, e.g. "curl -sL -o /tmp/app.AppImage <url> && chmod +x /tmp/app.AppImage". Returns exit code, stdout and stderr.',
    ),
  expression: z
    .string()
    .optional()
    .describe(
      "Required for action=eval. A JavaScript expression evaluated in the frontmost page, with the result returned as JSON. Use it to inspect the DOM and to click or fill elements by selector, e.g. \"(() => { const b = [...document.querySelectorAll('button')].find(x => /Log in/i.test(x.innerText)); b.click(); return 'clicked'; })()\".",
    ),
  app: z
    .string()
    .optional()
    .describe(
      'Required for action=launch. The application to start on the desktop, e.g. "naukri-launcher" or "google-chrome".',
    ),
  naukriAccountId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Which Naukri account's desktop to use, when the member has several: its credentialId from list_credentials. Later calls in this chat stay on it. When two accounts are used at the same time, pass it on every call.",
    ),
  credentialId: z
    .string()
    .uuid()
    .optional()
    .describe(
      'Required for action=fill_credential. Vault credential id from list_credentials. The secret is resolved server-side and never returned to you.',
    ),
  credentialField: z
    .enum(['username', 'password', 'cookie', 'otp', 'apiKey', 'phone'])
    .optional()
    .describe(
      'For action=fill_credential. Which field of the stored credential to fill. Defaults to password.',
    ),
  selector: z
    .string()
    .optional()
    .describe(
      'Required for action=fill_credential. CSS selector of the input to fill, e.g. "#password".',
    ),
  loadingMessage: z
    .string()
    .describe(
      "A brief, present-tense status message shown to the user while the action runs (e.g., 'Opening the airline site').",
    ),
  completedMessage: z
    .string()
    .optional()
    .describe(
      'A brief, past-tense status message shown after the action finishes. Falls back to the loading message when omitted.',
    ),
});
