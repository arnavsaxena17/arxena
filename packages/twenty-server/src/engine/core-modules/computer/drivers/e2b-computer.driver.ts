import { Sandbox, SandboxNotFoundError } from '@e2b/desktop';
import { Logger } from '@nestjs/common';
import { posix } from 'node:path';

import { isDefined } from 'twenty-shared/utils';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';
import {
  COMPUTER_ACTION_SETTLE_MS,
  COMPUTER_DISPLAY_HEIGHT,
  COMPUTER_DISPLAY_WIDTH,
  COMPUTER_NAVIGATE_SETTLE_MS,
} from 'src/engine/core-modules/computer/constants/computer.constants';
import {
  type ComputerActionRequest,
  type ComputerDriver,
  type ComputerExecutionContext,
  type ComputerExecutionResult,
  type ComputerOutputFile,
} from 'src/engine/core-modules/computer/drivers/interfaces/computer-driver.interface';
import { ComputerSessionConnections } from 'src/engine/core-modules/computer/drivers/utils/computer-session-connections.util';
import {
  ensureChromeExtensionPolicy,
  waitForChromeExtensions,
} from 'src/engine/core-modules/computer/drivers/utils/ensure-chrome-extension-policy.util';
import { getOrCreateComputerSandbox } from 'src/engine/core-modules/computer/drivers/utils/get-or-create-computer-sandbox.util';
import {
  loadUnpackedChromeExtension,
  UNPACKED_CHROME_EXTENSION_DIR,
  uploadChromeExtensionZip,
} from 'src/engine/core-modules/computer/drivers/utils/load-unpacked-chrome-extension.util';
import { openBrowserTab } from 'src/engine/core-modules/computer/drivers/utils/open-browser-tab.util';
import { prepareComputerDesktop } from 'src/engine/core-modules/computer/drivers/utils/prepare-computer-desktop.util';
import {
  readScreenText,
  SELECT_ACTIVE_PAGE_SCRIPT,
} from 'src/engine/core-modules/computer/drivers/utils/read-screen-text.util';
import { releaseComputerSandboxes } from 'src/engine/core-modules/computer/drivers/utils/release-computer-sandboxes.util';
import {
  runPageSteps,
  snapshotPage,
} from 'src/engine/core-modules/computer/drivers/utils/run-agent-browser.util';
import { startComputerStream } from 'src/engine/core-modules/computer/drivers/utils/start-computer-stream.util';
import { sweepExpiredComputerSandboxes } from 'src/engine/core-modules/computer/drivers/utils/sweep-expired-computer-sandboxes.util';
import { extractFileInfoOrThrow } from 'src/engine/core-modules/file/utils/extract-file-info-or-throw.utils';
import { getCvFileExtension } from 'src/engine/core-modules/file/utils/get-cv-file-extension.util';

export type E2BComputerDriverOptions = {
  apiKey: string;
  timeoutMs: number;
  idleTimeoutMs: number;
  chromeExtensionsEnabled: boolean;
  chromeExtensionIds?: string[];
  // Local path or http(s) URL to a built extension zip; when set, it is loaded
  // unpacked (developer mode) instead of force-installing from the Web Store.
  chromeExtensionZipPath?: string;
  template?: string;
};

const CHROME_BINARY = 'google-chrome';
const CHROME_CDP_PORT = 9222;
const LAUNCHER_CDP_PORT = 9223;
const LAUNCHER_APP = 'naukri-launcher';

// Chrome must run detached: awaiting the launch command would block until the
// browser exits, which is longer than any command timeout.
const launchChromeCommand = () =>
  `(setsid ${CHROME_BINARY} --remote-debugging-port=${CHROME_CDP_PORT} ` +
  '--disable-blink-features=AutomationControlled --lang=en-IN ' +
  '--user-data-dir=/tmp/computer-profile --no-first-run ' +
  '--no-default-browser-check --no-sandbox --start-maximized ' +
  'about:blank >/tmp/computer-chrome.log 2>&1 &); echo launched';

// Synthetic clicks (element.click(), dispatchEvent) are isTrusted:false and
// sites like Naukri record them as automation. eval is for reading the page;
// activation goes through run_steps or click, which use trusted input events.
const SYNTHETIC_ACTIVATION_PATTERN =
  /\.click\s*\(|dispatchEvent\s*\(|\.submit\s*\(/;

const EVAL_PAGE_TEXT_MAX_CHARS = 1_200;
const MAX_OPEN_TABS = 6;
const MAX_EXPORTED_DOWNLOADS = 5;
const MAX_EXPORTED_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const NAUKRI_SCRIPT_TIMEOUT_MS = 300_000;

export class E2BComputerDriver implements ComputerDriver {
  private readonly logger = new Logger(E2BComputerDriver.name);

  // The desktop must outlive one action and the idle window before it pauses
  private readonly aliveTimeoutMs: number;
  private readonly sessionConnections: ComputerSessionConnections;
  // Resdex preview links that already answered linkUnavailable, per session.
  // Reopening one only adds another hit to the error endpoint; the agent must
  // rerun the search for a fresh link instead.
  private readonly expiredLinks = new Map<string, Set<string>>();

  constructor(private readonly options: E2BComputerDriverOptions) {
    this.aliveTimeoutMs = Math.max(options.timeoutMs, options.idleTimeoutMs);
    this.sessionConnections = new ComputerSessionConnections(
      this.aliveTimeoutMs,
    );
  }

  isEnabled(): boolean {
    return this.options.apiKey.length > 0;
  }

  async execute(
    request: ComputerActionRequest,
    context?: ComputerExecutionContext,
  ): Promise<ComputerExecutionResult> {
    const sessionId = context?.sessionId;

    return sessionId
      ? this.executeInSession(this.desktopSessionId(sessionId), request)
      : this.executeOnce(request);
  }

  private desktopSessionId(sessionId: string): string {
    // Previously provisioned desktops can still have the extension installed.
    return this.options.chromeExtensionsEnabled
      ? sessionId
      : `${sessionId}:extensions-disabled`;
  }

  // Looking the desktop up, connecting and refreshing its timeout are separate
  // calls to E2B, several times slower than the action itself. While the desktop
  // is known to be alive its connection is reused, and the refresh runs beside
  // the action instead of before it.
  private async executeInSession(
    sessionId: string,
    request: ComputerActionRequest,
  ): Promise<ComputerExecutionResult> {
    const connected = this.sessionConnections.get(sessionId);

    if (isDefined(connected)) {
      const startedAt = Date.now();
      const [refresh, action, stream] = await Promise.allSettled([
        connected.setTimeout(this.aliveTimeoutMs),
        this.performAction(connected, request, sessionId),
        startComputerStream(connected),
      ]);

      if (refresh.status === 'fulfilled') {
        this.sessionConnections.set(sessionId, connected, startedAt);
      } else {
        this.sessionConnections.delete(sessionId);
      }

      // Another process can remove the desktop. Nothing ran in that case, so
      // the action is safe to repeat on the desktop the session has now.
      const isDesktopGone =
        refresh.status === 'rejected' &&
        refresh.reason instanceof SandboxNotFoundError;

      if (!isDesktopGone) {
        if (action.status === 'rejected') {
          throw action.reason;
        }

        return this.withStreamUrl(
          action.value,
          stream.status === 'fulfilled' ? stream.value : undefined,
        );
      }
    }

    const startedAt = Date.now();
    const { sandbox } = await getOrCreateComputerSandbox({
      sandboxApi: Sandbox,
      apiKey: this.options.apiKey,
      sessionId,
      timeoutMs: this.options.timeoutMs,
      idleTimeoutMs: this.options.idleTimeoutMs,
      createSandbox: async (
        sandboxApi,
        apiKey,
        sandboxSessionId,
        aliveTimeoutMs,
      ) => {
        const sandbox = await sandboxApi.create(
          this.options.template || 'desktop',
          {
            apiKey,
            timeoutMs: aliveTimeoutMs,
            // Pause instead of kill on idle expiry so a logged-in desktop
            // survives and resumes on the next connect.
            lifecycle: { onTimeout: 'pause', autoResume: true },
            resolution: [COMPUTER_DISPLAY_WIDTH, COMPUTER_DISPLAY_HEIGHT],
            metadata: {
              [COMPUTER_SESSION_METADATA_KEY]: sandboxSessionId,
            },
          },
        );

        await prepareComputerDesktop(
          sandbox,
          this.options.chromeExtensionsEnabled,
        );

        return sandbox;
      },
    });

    this.sessionConnections.set(sessionId, sandbox, startedAt);

    const streamUrl = await startComputerStream(sandbox);

    return this.withStreamUrl(
      await this.performAction(sandbox, request, sessionId),
      streamUrl,
    );
  }

  // Without a session the desktop must not outlive this call
  private async executeOnce(
    request: ComputerActionRequest,
  ): Promise<ComputerExecutionResult> {
    const sandbox = await Sandbox.create(this.options.template || 'desktop', {
      apiKey: this.options.apiKey,
      timeoutMs: this.options.timeoutMs,
      resolution: [COMPUTER_DISPLAY_WIDTH, COMPUTER_DISPLAY_HEIGHT],
    });

    try {
      await prepareComputerDesktop(
        sandbox,
        this.options.chromeExtensionsEnabled,
      );

      return await this.performAction(sandbox, request);
    } finally {
      await sandbox.kill().catch(() => undefined);
    }
  }

  private withStreamUrl(
    result: ComputerExecutionResult,
    streamUrl: string | undefined,
  ): ComputerExecutionResult {
    return streamUrl ? { ...result, streamUrl } : result;
  }

  private async performAction(
    sandbox: Sandbox,
    request: ComputerActionRequest,
    sessionId?: string,
  ): Promise<ComputerExecutionResult> {
    const { action } = request;

    switch (action) {
      case 'open': {
        if (!request.url) {
          return {
            summary: 'open requires a url',
            files: [],
            error: 'missing url',
          };
        }

        if (sessionId && this.expiredLinks.get(sessionId)?.has(request.url)) {
          return {
            summary: 'Refused to reopen an expired Resdex link',
            files: [],
            error:
              'This Resdex link already answered linkUnavailable. Do not open it again: rerun the search that found the person to get a new link.',
          };
        }

        await this.ensureBrowser(sandbox);

        // A new tab, so an already-running browser keeps its cookies and logins
        const { isReused, isLinkExpired } = await openBrowserTab(sandbox, {
          port: CHROME_CDP_PORT,
          url: request.url,
          reuseOpenTab: request.reuseOpenTab ?? false,
          settleMs: COMPUTER_NAVIGATE_SETTLE_MS,
          maxOpenTabs: MAX_OPEN_TABS,
        });
        const screen = await this.describeScreen(
          sandbox,
          isReused
            ? `${request.url} was already open: switched to its tab without reloading it. Press F5 only if you need fresh content`
            : `Opened ${request.url}`,
        );

        if (isLinkExpired && sessionId) {
          const expired = this.expiredLinks.get(sessionId) ?? new Set<string>();

          expired.add(request.url);
          this.expiredLinks.set(sessionId, expired);
        }

        return isLinkExpired
          ? {
              ...screen,
              error:
                'This Resdex link has expired. Do not open it again: rerun the search that found the person to get a new link.',
            }
          : screen;
      }

      case 'click': {
        if (request.x === undefined || request.y === undefined) {
          return {
            summary: 'click requires x and y',
            files: [],
            error: 'missing coordinates',
          };
        }

        // The SDK's own click waits for the pointer to move, which hangs for
        // 15 s when it is already on the spot
        await sandbox.commands.run(
          `xdotool mousemove ${request.x} ${request.y} click 1`,
        );

        return this.describeScreen(
          sandbox,
          `Clicked at (${request.x}, ${request.y})`,
          { settleMs: COMPUTER_ACTION_SETTLE_MS },
        );
      }

      case 'move': {
        if (request.x === undefined || request.y === undefined) {
          return {
            summary: 'move requires x and y',
            files: [],
            error: 'missing coordinates',
          };
        }

        await sandbox.commands.run(
          `xdotool mousemove ${request.x} ${request.y}`,
        );

        return { summary: `Moved to (${request.x}, ${request.y})`, files: [] };
      }

      case 'type': {
        if (!request.text) {
          return {
            summary: 'type requires text',
            files: [],
            error: 'missing text',
          };
        }

        // Chunked so long text does not drop characters
        await sandbox.write(request.text, { chunkSize: 50, delayInMs: 10 });

        return this.describeScreen(
          sandbox,
          `Typed ${request.text.length} characters`,
          { settleMs: COMPUTER_ACTION_SETTLE_MS },
        );
      }

      case 'key': {
        if (!request.keys?.length) {
          return {
            summary: 'key requires keys',
            files: [],
            error: 'missing keys',
          };
        }

        await sandbox.press(request.keys);

        return this.describeScreen(
          sandbox,
          `Pressed ${request.keys.join('+')}`,
          { settleMs: COMPUTER_ACTION_SETTLE_MS },
        );
      }

      case 'scroll': {
        const amount = Math.abs(request.amount ?? 5);
        const direction = (request.amount ?? 0) < 0 ? 'down' : 'up';

        await sandbox.scroll(direction, amount);

        return this.describeScreen(
          sandbox,
          `Scrolled ${direction} by ${amount}`,
          { settleMs: COMPUTER_ACTION_SETTLE_MS },
        );
      }

      case 'wait': {
        const durationMs = Math.min(request.durationMs ?? 2_000, 30_000);

        return this.describeScreen(sandbox, `Waited ${durationMs}ms`, {
          settleMs: durationMs,
        });
      }

      case 'exec': {
        if (!request.command) {
          return {
            summary: 'exec requires a command',
            files: [],
            error: 'missing command',
          };
        }

        // The Naukri scripts drive Chrome over CDP: make sure it is up first.
        const isNaukriScript = request.command.includes('arx-naukri');

        if (isNaukriScript) {
          await this.ensureBrowser(sandbox);
        }

        // A shell command is the only way to install software in the sandbox,
        // which some logins require (a desktop launcher, for example).
        const execution = await sandbox.commands
          .run(request.command, {
            // A slow page and a 90 s wait for the Excel outlast the default
            timeoutMs: isNaukriScript
              ? Math.max(this.options.timeoutMs, NAUKRI_SCRIPT_TIMEOUT_MS)
              : this.options.timeoutMs,
          })
          .catch((error: unknown) => ({
            exitCode: -1,
            stdout: '',
            stderr: error instanceof Error ? error.message : String(error),
          }));

        const stdout = (execution.stdout ?? '').trim();
        const stderr = (execution.stderr ?? '').trim();
        const exitCode = execution.exitCode ?? -1;
        const outputPaths = stdout
          .split('\n')
          .filter((line) => line.startsWith('ARX_OUTPUT_FILE:'))
          .map((line) => line.slice('ARX_OUTPUT_FILE:'.length));
        const files: ComputerOutputFile[] = [];

        if (
          exitCode === 0 &&
          request.command.includes('ARX_OUTPUT_FILE:') &&
          outputPaths.length > 0
        ) {
          try {
            if (outputPaths.length > MAX_EXPORTED_DOWNLOADS) {
              throw new Error(
                `Export at most ${MAX_EXPORTED_DOWNLOADS} downloads per command`,
              );
            }

            let bytesRemaining = MAX_EXPORTED_DOWNLOAD_BYTES;

            for (const outputPath of new Set(outputPaths)) {
              const file = await this.exportDownload(
                sandbox,
                outputPath,
                bytesRemaining,
              );

              files.push(file);
              bytesRemaining -= file.content.length;
            }
          } catch (error) {
            return {
              summary: 'Could not export the browser download',
              files,
              error: error instanceof Error ? error.message : String(error),
            };
          }
        }

        // Output is capped so one noisy command cannot flood the context
        const output = [
          `exit ${exitCode}`,
          stdout ? `stdout:\n${stdout.slice(0, 8_000)}` : '',
          stderr ? `stderr:\n${stderr.slice(0, 4_000)}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        return {
          summary: `Ran command (exit ${exitCode})`,
          text: output,
          files,
          error: exitCode === 0 ? undefined : `command exited ${exitCode}`,
        };
      }

      case 'fill_credential': {
        if (!request.selector || !request.credentialValue) {
          return {
            summary: 'fill_credential requires selector and credentialValue',
            files: [],
            error: 'missing selector or credentialValue',
          };
        }

        // The secret is written to a temp file inside the sandbox and read by
        // the page script, so it never appears in a shell command line or in
        // the tool result.
        const secretPath = `/tmp/.cv-${Date.now()}-${Math.random().toString(36).slice(2)}`;

        await sandbox.files.write(secretPath, request.credentialValue);

        const fillExpression = `(() => {
          const el = document.querySelector(${JSON.stringify(request.selector)});
          if (!el) return 'NOT_FOUND';
          el.focus();
          el.value = SECRET;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return 'FILLED';
        })()`;

        const fillScript = `
import json
import urllib.request
import websocket

secret = open(${JSON.stringify(secretPath)}, "r", encoding="utf-8").read()
expression = ${JSON.stringify(fillExpression)}.replace("SECRET", json.dumps(secret))

targets = json.load(urllib.request.urlopen("http://127.0.0.1:${CHROME_CDP_PORT}/json", timeout=5))
pages = [t for t in targets if t.get("type") == "page"]
if not pages:
    print("CDP_NO_PAGE")
    raise SystemExit(0)

connection = websocket.create_connection(pages[0]["webSocketDebuggerUrl"], timeout=30)
connection.send(json.dumps({
    "id": 1,
    "method": "Runtime.evaluate",
    "params": {"expression": expression, "returnByValue": True},
}))
while True:
    message = json.loads(connection.recv())
    if message.get("id") == 1:
        print("VALUE:" + json.dumps(message.get("result", {}).get("result", {}).get("value")))
        break
connection.close()
`;

        const encoded = Buffer.from(fillScript, 'utf8').toString('base64');

        try {
          const execution = await sandbox.commands.run(
            `echo ${encoded} | base64 -d | python3 -`,
            { timeoutMs: 60_000 },
          );

          const filled = (execution.stdout ?? '').includes('"FILLED"');

          return {
            summary: filled
              ? 'Filled the credential field'
              : 'Could not fill the credential field',
            files: [],
            error: filled ? undefined : 'fill failed',
          };
        } finally {
          await sandbox.commands
            .run(`rm -f ${secretPath}`, { timeoutMs: 5_000 })
            .catch(() => undefined);
        }
      }

      case 'eval': {
        if (!request.expression) {
          return {
            summary:
              'eval requires the `expression` field (spelled exactly `expression`): the JavaScript to run in the page. No other field name is read.',
            files: [],
            error: 'missing expression',
          };
        }

        if (SYNTHETIC_ACTIVATION_PATTERN.test(request.expression)) {
          return {
            summary: 'Refused a synthetic click from eval',
            files: [],
            error:
              'eval cannot click or dispatch events: element.click() and dispatchEvent() are isTrusted:false and sites flag them. Use run_steps (click/check/select) or click at the control coordinates instead.',
          };
        }

        // Clicking by pixel is guesswork; evaluating a selector in the page is
        // exact. This is the reliable path for finding and activating elements.
        const evaluation = await this.evaluateInPage(
          sandbox,
          request.expression,
        );

        if (evaluation.error) {
          return {
            summary: 'Page evaluation failed',
            text: evaluation.error,
            files: [],
            error: evaluation.error,
          };
        }

        const screen = await this.describeScreen(
          sandbox,
          `Evaluated expression in page`,
          { settleMs: COMPUTER_ACTION_SETTLE_MS },
        );

        // The result is what the expression was for; the whole page text on
        // every eval spills the result to a file and hides it from the model
        const pageText =
          evaluation.value &&
          (screen.text ?? '').length > EVAL_PAGE_TEXT_MAX_CHARS
            ? `${(screen.text ?? '').slice(0, EVAL_PAGE_TEXT_MAX_CHARS)}\n… (page text clipped; read_text returns all of it)`
            : screen.text;

        return {
          ...screen,
          text: [
            evaluation.value ? `result:\n${evaluation.value}` : '',
            pageText ? `page text:\n${pageText}` : '',
          ]
            .filter(Boolean)
            .join('\n\n'),
        };
      }

      case 'launch': {
        if (!request.app) {
          return {
            summary: 'launch requires an app',
            files: [],
            error: 'missing app',
          };
        }

        const app = request.app;

        if (app === LAUNCHER_APP) {
          await this.ensureLauncherRunning(sandbox);
        } else if (app === CHROME_BINARY) {
          await this.ensureBrowser(sandbox);
        } else {
          await sandbox.commands
            .run(
              `(setsid gtk-launch ${app} >/tmp/computer-launch.log 2>&1 &); echo launched`,
              { timeoutMs: 10_000 },
            )
            .catch(() => undefined);
        }

        return this.describeScreen(sandbox, `Launched ${app}`, {
          settleMs: COMPUTER_NAVIGATE_SETTLE_MS,
        });
      }

      case 'read_text': {
        return this.describeScreen(sandbox, 'Read the screen');
      }

      case 'snapshot': {
        const page = await snapshotPage(sandbox, {
          selector: request.selector,
          timeoutMs: this.options.timeoutMs,
        });

        return {
          ...page,
          summary: page.error
            ? 'Could not list the page controls'
            : 'Listed the page controls',
          files: [],
        };
      }

      case 'run_steps': {
        if (!request.steps?.length) {
          return {
            summary: 'run_steps requires steps',
            files: [],
            error: 'missing steps',
          };
        }

        const page = await runPageSteps(sandbox, {
          steps: request.steps,
          timeoutMs: this.options.timeoutMs,
        });

        return {
          ...page,
          summary: page.error
            ? 'Stopped before the end of the steps'
            : `Ran ${request.steps.length} steps`,
          files: [],
        };
      }

      case 'read_file': {
        if (!request.path) {
          return {
            summary: 'read_file requires a path',
            files: [],
            error: 'missing path',
          };
        }

        try {
          const content = await sandbox.files.read(request.path);

          return {
            summary: `Read ${request.path}`,
            text: content,
            files: [],
          };
        } catch (error) {
          return {
            summary: `Could not read ${request.path}`,
            files: [],
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }

      case 'screenshot': {
        return this.describeScreen(sandbox, 'Took a screenshot', {
          includeScreenshot: true,
        });
      }

      default: {
        return {
          summary: `Unsupported action`,
          files: [],
          error: `unknown action`,
        };
      }
    }
  }

  private async exportDownload(
    sandbox: Sandbox,
    requestedPath: string,
    bytesRemaining: number,
  ): Promise<ComputerOutputFile> {
    const encodedPath = Buffer.from(requestedPath).toString('base64');
    const { stdout } = await sandbox.commands
      .run(
        `requested=$(printf '%s' '${encodedPath}' | base64 -d)
directory=$(realpath -e -- "$HOME/Downloads") || exit 1
file=$(realpath -e -- "$requested") || exit 1
case "$file" in "$directory"/*) ;; *) exit 1 ;; esac
test -f "$file" || exit 1
printf '%s\\n' "$file"
stat -c '%s' -- "$file"`,
        { timeoutMs: this.options.timeoutMs },
      )
      .catch(() => {
        throw new Error(
          'Choose a completed file in the sandbox Downloads folder',
        );
      });
    const [path, size] = stdout.trim().split('\n');
    const byteLength = Number(size);

    if (!Number.isSafeInteger(byteLength) || byteLength <= 0) {
      throw new Error('The download must contain at least 1 byte');
    }

    if (byteLength > bytesRemaining) {
      throw new Error(
        'Downloads exported in one command must total at most 50 MB',
      );
    }

    const content = Buffer.from(
      await sandbox.files.read(path, { format: 'bytes' }),
    );

    if (content.length !== byteLength) {
      throw new Error('The download changed while it was being exported');
    }

    const filename = posix.basename(path);
    const extension = posix.extname(filename).toLowerCase();
    const { mimeType } = await extractFileInfoOrThrow({
      file: content,
      filename,
    });

    // Judged by content: sites name DOCX and RTF files .doc too
    if (
      !['.pdf', '.doc', '.docx'].includes(extension) ||
      !isDefined(getCvFileExtension(mimeType))
    ) {
      throw new Error(
        'The download must be the original PDF or Word file from the site, not a file built from page content',
      );
    }

    return { filename, content, mimeType };
  }

  private async ensureLauncherRunning(sandbox: Sandbox): Promise<void> {
    const launcherCdpUp = await this.isPortReachable(
      sandbox,
      LAUNCHER_CDP_PORT,
    );

    if (launcherCdpUp) {
      return;
    }

    await sandbox.commands
      .run(
        `(setsid gtk-launch ${LAUNCHER_APP} >/tmp/computer-launch.log 2>&1 &); echo launched`,
        { timeoutMs: 10_000 },
      )
      .catch(() => undefined);

    await sandbox.commands
      .run(
        `for attempt in $(seq 1 40); do ` +
          `curl -s --max-time 2 http://127.0.0.1:${LAUNCHER_CDP_PORT}/json/version ` +
          '>/dev/null 2>&1 && exit 0; sleep 1; done; exit 1',
        { timeoutMs: 60_000 },
      )
      .catch(() => undefined);
  }

  private async isPortReachable(
    sandbox: Sandbox,
    port: number,
  ): Promise<boolean> {
    try {
      const execution = await sandbox.commands.run(
        `curl -s --max-time 3 http://127.0.0.1:${port}/json/version`,
        { timeoutMs: 8_000 },
      );

      return (execution.stdout ?? '').includes('Browser');
    } catch {
      return false;
    }
  }

  // Chrome with its debugging port, whatever state
  // the desktop is in: a reused desktop, a Chrome that was closed, or one that
  // hung (its process still up but CDP silent, which a relaunch alone does not
  // fix because the new launch joins the hung process).
  private async ensureBrowser(sandbox: Sandbox): Promise<void> {
    // Two misses a few seconds apart: a busy Chrome can miss one check, and
    // killing a live Chrome would drop its session cookies
    const reachable =
      (await this.isCdpReachable(sandbox)) ||
      (await sandbox.wait(5_000).then(() => this.isCdpReachable(sandbox)));

    if (!reachable) {
      await sandbox.commands
        .run(
          'pgrep -x chrome >/dev/null && pkill -9 -x chrome; sleep 1; true',
          {
            timeoutMs: 15_000,
          },
        )
        .catch(() => undefined);
    }

    // websocket-client is not in the desktop image, and the DOM text path
    // needs it. Best effort: without it we fall back to the window title.
    await sandbox.commands
      .run(
        'python3 -c "import websocket" 2>/dev/null || pip3 install --quiet websocket-client',
        { timeoutMs: 120_000 },
      )
      .catch(() => undefined);

    const extensionZipPath = this.options.chromeExtensionsEnabled
      ? this.options.chromeExtensionZipPath
      : undefined;
    const extensionIds =
      !this.options.chromeExtensionsEnabled || extensionZipPath
        ? []
        : (this.options.chromeExtensionIds ?? []);

    // The policy is only read when Chrome starts, so write it before the
    // first launch. A desktop reused from an older build may already have
    // Chrome running without it, so restart Chrome in that case.
    await ensureChromeExtensionPolicy(sandbox, extensionIds).catch(
      () => undefined,
    );

    let cdpUp = await this.isCdpReachable(sandbox);

    if (cdpUp && extensionIds.length > 0) {
      const extensionsReady = await waitForChromeExtensions(
        sandbox,
        extensionIds,
        CHROME_CDP_PORT,
        5_000,
      );

      if (!extensionsReady) {
        await sandbox.commands
          .run('pkill -x chrome || true', { timeoutMs: 10_000 })
          .catch(() => undefined);
        await sandbox.wait(1_000);
        cdpUp = false;
      }
    }

    const launchedChrome = !cdpUp;

    if (launchedChrome) {
      await sandbox.commands.run(launchChromeCommand(), {
        timeoutMs: 10_000,
      });
    }

    await this.waitForCdp(sandbox);

    if (extensionZipPath) {
      const unpackedReady = await sandbox.commands
        .run(
          `test -f ${UNPACKED_CHROME_EXTENSION_DIR}/manifest.json && echo ready`,
          { timeoutMs: 10_000 },
        )
        .then((execution) => (execution.stdout ?? '').includes('ready'))
        .catch(() => false);

      if (!unpackedReady) {
        await uploadChromeExtensionZip(sandbox, extensionZipPath).catch(
          (error: unknown) =>
            this.logger.warn(
              `Could not upload Chrome extension zip: ${error instanceof Error ? error.message : String(error)}`,
            ),
        );
      }

      const loadedId = await loadUnpackedChromeExtension(
        sandbox,
        CHROME_CDP_PORT,
      );

      if (loadedId) {
        await waitForChromeExtensions(sandbox, [loadedId], CHROME_CDP_PORT);
      } else {
        this.logger.warn(
          'Could not load the unpacked Chrome extension over CDP',
        );
      }

      if (launchedChrome) {
        await sandbox.wait(4_000);
      }
    } else if (extensionIds.length > 0) {
      await waitForChromeExtensions(sandbox, extensionIds, CHROME_CDP_PORT);

      // On first install the extension opens its own bootstrap tabs a few
      // seconds after its service worker appears. Let them settle so they
      // do not steal focus from the page the agent is about to open.
      if (launchedChrome) {
        await sandbox.wait(4_000);
      }
    }
  }

  private async isCdpReachable(sandbox: Sandbox): Promise<boolean> {
    try {
      const execution = await sandbox.commands.run(
        `curl -s --max-time 3 http://127.0.0.1:${CHROME_CDP_PORT}/json/version`,
        { timeoutMs: 8_000 },
      );

      return (execution.stdout ?? '').includes('Browser');
    } catch {
      return false;
    }
  }

  // Runs an expression in the frontmost page over CDP. The script is
  // base64-encoded so no shell quoting can mangle the user's JavaScript.
  private async evaluateInPage(
    sandbox: Sandbox,
    expression: string,
  ): Promise<{ value?: string; error?: string }> {
    const script = `${SELECT_ACTIVE_PAGE_SCRIPT}
try:
    import websocket
except ImportError:
    print("CDP_NO_WEBSOCKET")
    sys.exit(0)

try:
    connection = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=30)
    connection.send(json.dumps({
        "id": 1,
        "method": "Runtime.evaluate",
        "params": {
            "expression": ${JSON.stringify(expression)},
            "returnByValue": True,
            "awaitPromise": True,
        },
    }))

    while True:
        message = json.loads(connection.recv())
        if message.get("id") != 1:
            continue

        result = message.get("result", {})

        if "exceptionDetails" in result:
            details = result["exceptionDetails"]
            text = details.get("exception", {}).get("description") or details.get("text") or "unknown error"
            print("EXCEPTION:" + str(text)[:2000])
            break

        value = result.get("result", {}).get("value")
        print("VALUE:" + json.dumps(value)[:20000])
        break

    connection.close()
except Exception as error:
    print("CDP_ERROR:" + str(error)[:500])
`;

    const encodedScript = Buffer.from(script, 'utf8').toString('base64');

    try {
      const execution = await sandbox.commands.run(
        `echo ${encodedScript} | base64 -d | python3 -`,
        { timeoutMs: 60_000 },
      );

      const stdout = execution.stdout ?? '';

      if (stdout.includes('CDP_UNAVAILABLE')) {
        return { error: 'The browser is not running with remote debugging.' };
      }

      if (stdout.includes('CDP_NO_PAGE')) {
        return { error: 'No page is open in the browser.' };
      }

      if (stdout.includes('CDP_NO_WEBSOCKET')) {
        return { error: 'websocket-client is not installed in the sandbox.' };
      }

      const exceptionLine = stdout
        .split('\n')
        .find((line) => line.startsWith('EXCEPTION:'));

      if (exceptionLine) {
        return { error: exceptionLine.slice('EXCEPTION:'.length) };
      }

      const valueLine = stdout
        .split('\n')
        .find((line) => line.startsWith('VALUE:'));

      if (valueLine) {
        return { value: valueLine.slice('VALUE:'.length) };
      }

      const errorLine = stdout
        .split('\n')
        .find((line) => line.startsWith('CDP_ERROR:'));

      return {
        error: errorLine
          ? errorLine.slice('CDP_ERROR:'.length)
          : 'The page evaluation returned no result.',
      };
    } catch (error) {
      return {
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  // Chrome needs several seconds to open the debugging port; polling beats a
  // fixed sleep that is either too short (empty text) or too slow.
  private async waitForCdp(sandbox: Sandbox): Promise<boolean> {
    try {
      await sandbox.commands.run(
        `for attempt in $(seq 1 40); do ` +
          `curl -s --max-time 2 http://127.0.0.1:${CHROME_CDP_PORT}/json/version ` +
          '>/dev/null 2>&1 && exit 0; sleep 1; done; exit 1',
        { timeoutMs: 60_000 },
      );

      return true;
    } catch {
      return false;
    }
  }

  // Every action answers with the same observation shape: what happened plus the
  // current screen text. The model only pays for an image when it asks for one.
  private async describeScreen(
    sandbox: Sandbox,
    summary: string,
    options?: { includeScreenshot?: boolean; settleMs?: number },
  ): Promise<ComputerExecutionResult> {
    const screen = await readScreenText(sandbox, options?.settleMs);

    const files = options?.includeScreenshot
      ? [await this.takeScreenshot(sandbox)]
      : [];

    const textNote = screen.text
      ? undefined
      : screen.reason === 'cdp_unavailable'
        ? screen.isLauncherActive
          ? 'Screen text unavailable: the launcher was not started with remote debugging. Use screenshot to see the page.'
          : 'Screen text unavailable: the browser was not started with remote debugging. Use screenshot to see the page.'
        : 'Screen text unavailable. Use screenshot to see the page.';

    return {
      summary: textNote ? `${summary}. ${textNote}` : summary,
      text: screen.text,
      windowTitle: screen.windowTitle,
      files,
    };
  }

  private async takeScreenshot(sandbox: Sandbox) {
    const raw = await sandbox.screenshot();

    return {
      filename: `screen-${Date.now()}.png`,
      // screenshot() returns a Uint8Array, not a Buffer
      content: Buffer.from(raw),
      mimeType: 'image/png',
    };
  }

  async releaseSession(sessionId: string): Promise<void> {
    const desktopSessionId = this.desktopSessionId(sessionId);
    this.sessionConnections.delete(desktopSessionId);
    this.expiredLinks.delete(desktopSessionId);
    await releaseComputerSandboxes(
      Sandbox,
      this.options.apiKey,
      desktopSessionId,
    );
  }

  async extendSession(sessionId: string, timeoutMs: number): Promise<void> {
    const desktopSessionId = this.desktopSessionId(sessionId);
    const paginator = Sandbox.list({
      apiKey: this.options.apiKey,
      query: {
        state: ['running', 'paused'],
        metadata: { [COMPUTER_SESSION_METADATA_KEY]: desktopSessionId },
      },
    });

    const sandboxes: Awaited<ReturnType<typeof paginator.nextItems>> = [];

    while (paginator.hasNext) {
      sandboxes.push(...(await paginator.nextItems()));
    }

    await Promise.all(
      sandboxes
        .filter(
          (sandbox) =>
            sandbox.metadata?.[COMPUTER_SESSION_METADATA_KEY] ===
            desktopSessionId,
        )
        .map((sandbox) =>
          Sandbox.setTimeout(sandbox.sandboxId, timeoutMs, {
            apiKey: this.options.apiKey,
          }).catch(() => undefined),
        ),
    );
  }

  async sweepExpiredSessions(maxAgeMs: number): Promise<number> {
    return sweepExpiredComputerSandboxes(
      Sandbox,
      this.options.apiKey,
      maxAgeMs,
    );
  }
}
