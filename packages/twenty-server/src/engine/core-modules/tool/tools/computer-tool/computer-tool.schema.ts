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
      'snapshot',
      'run_steps',
    ])
    .describe(
      'What to do on the desktop. read_text returns the visible text of the frontmost window and costs far fewer tokens than screenshot, so read before you screenshot. snapshot lists the controls of the page in front, each with a ref such as @e3. run_steps fills, clicks and waits on several of them in one call and returns a new snapshot; prefer it for forms and for clicking. eval runs JavaScript in the page, for what those two cannot reach. exec runs a shell command in the sandbox, for installing software or inspecting files.',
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
      "Required for action=eval. A JavaScript expression evaluated in the frontmost page, with the result returned as JSON. Use it to read the DOM only: element.click() and dispatchEvent() are refused because they are untrusted (isTrusted:false) and sites flag them. To activate a control use run_steps (click/check/select) or click at its coordinates.",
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
      'Required for action=fill_credential: CSS selector of the input to fill, e.g. "#password". Optional for action=snapshot: list only this part of the page.',
    ),
  steps: z
    .array(
      z.object({
        do: z
          .enum([
            'fill',
            'type',
            'click',
            'select',
            'check',
            'uncheck',
            'press',
            'wait_for',
            'wait_for_text',
            'wait_ms',
          ])
          .describe(
            'fill replaces the content of a field, rich text editors included; type adds to it key by key. select picks from a native dropdown. press sends a key such as Enter to the focused element. wait_for waits for target, wait_for_text for the text in value, up to 8 s each.',
          ),
        target: z
          .string()
          .optional()
          .describe(
            'The element: a ref from the latest snapshot ("@e3"), a CSS selector, or "text=Save". Not used by press, wait_for_text and wait_ms.',
          ),
        value: z
          .string()
          .optional()
          .describe(
            'The text for fill and type, the option label for select, the key for press, the text for wait_for_text, or milliseconds for wait_ms.',
          ),
      }),
    )
    .min(1)
    .max(25)
    .optional()
    .describe(
      'Required for action=run_steps. Run in order; the first failure stops the rest. Example: [{"do":"fill","target":"@e4","value":"CEO"},{"do":"click","target":"@e9"},{"do":"wait_for_text","value":"Saved"}].',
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
