import { type Sandbox } from '@e2b/desktop';

// Chrome must be started with remote debugging for the DOM text path. Without it
// we fall back to the window title, which is coarser but still text (no image
// tokens). The script is base64-encoded so no shell quoting can mangle it.
const CHROME_CDP_PORT = 9222;
// Naukri Launcher is an Electron app with its own debugging port. When its
// window is in front, the page the agent needs to read lives there, not in
// Chrome.
const LAUNCHER_CDP_PORT = 9223;

const buildDomTextScript = (port: number): string => `
import json
import sys
import urllib.request

try:
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:${port}/json", timeout=5))
except Exception:
    print("CDP_UNAVAILABLE")
    sys.exit(0)

pages = [target for target in targets if target.get("type") == "page"]
if not pages:
    print("CDP_NO_PAGE")
    sys.exit(0)

# Extensions can open their own tabs, so the first page in the target list is
# not necessarily the one in front. Match the active window title instead.
active_title = ""
try:
    import subprocess
    active_title = subprocess.check_output(
        ["xdotool", "getactivewindow", "getwindowname"],
        stderr=subprocess.DEVNULL,
        timeout=5,
    ).decode("utf-8", "ignore").strip()
except Exception:
    pass

page = pages[0]
if active_title:
    for candidate in pages:
        title = candidate.get("title") or ""
        if title and active_title.startswith(title):
            page = candidate
            break

print("TITLE:" + (page.get("title") or ""))

try:
    import websocket
except ImportError:
    print("CDP_NO_WEBSOCKET")
    sys.exit(0)

try:
    websocket_connection = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=10)
    websocket_connection.send(json.dumps({
        "id": 1,
        "method": "Runtime.evaluate",
        "params": {"expression": "document.body.innerText", "returnByValue": True},
    }))

    while True:
        message = json.loads(websocket_connection.recv())
        if message.get("id") == 1:
            value = message.get("result", {}).get("result", {}).get("value")
            print("TEXT_START")
            print(value or "")
            break

    websocket_connection.close()
except Exception as error:
    print("CDP_ERROR:" + str(error)[:200])
`;

export type ScreenTextResult = {
  text?: string;
  windowTitle?: string;
  // Why the text path produced nothing, so the caller can tell the model which
  // action to use instead of silently returning an empty string
  reason?: 'cdp_unavailable' | 'no_websocket' | 'no_page' | 'error';
};

const readTitleLine = (stdout: string): string | undefined => {
  const titleLine = stdout
    .split('\n')
    .find((line) => line.startsWith('TITLE:'));

  const title = titleLine?.slice('TITLE:'.length).trim();

  return title?.length ? title : undefined;
};

const extractVisibleText = (stdout: string): string => {
  const textMarker = stdout.indexOf('TEXT_START');

  if (textMarker === -1) {
    return '';
  }

  return stdout
    .slice(textMarker + 'TEXT_START'.length)
    .replace(/[\u202f\u00a0]/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

export const readActiveWindowClass = async (
  sandbox: Sandbox,
): Promise<string | undefined> => {
  try {
    const execution = await sandbox.commands.run(
      'xprop -id $(xdotool getactivewindow 2>/dev/null) WM_CLASS 2>/dev/null',
      { timeoutMs: 10_000 },
    );

    const windowClass = (execution.stdout ?? '').trim();

    return windowClass.length ? windowClass.toLowerCase() : undefined;
  } catch {
    return undefined;
  }
};

export const isLauncherWindowActive = async (
  sandbox: Sandbox,
): Promise<boolean> => {
  const windowClass = await readActiveWindowClass(sandbox);

  return Boolean(windowClass?.includes('naukri'));
};

export const readScreenText = async (
  sandbox: Sandbox,
): Promise<ScreenTextResult> => {
  const port = (await isLauncherWindowActive(sandbox))
    ? LAUNCHER_CDP_PORT
    : CHROME_CDP_PORT;
  const encodedScript = Buffer.from(buildDomTextScript(port), 'utf8').toString(
    'base64',
  );

  try {
    const execution = await sandbox.commands.run(
      `echo ${encodedScript} | base64 -d | python3 -`,
      { timeoutMs: 20_000 },
    );

    const stdout = execution.stdout ?? '';
    const text = extractVisibleText(stdout);

    if (text.length > 0) {
      return { text, windowTitle: readTitleLine(stdout) };
    }

    if (stdout.includes('CDP_UNAVAILABLE')) {
      return { reason: 'cdp_unavailable' };
    }

    if (stdout.includes('CDP_NO_WEBSOCKET')) {
      return { reason: 'no_websocket' };
    }

    if (stdout.includes('CDP_NO_PAGE')) {
      return { reason: 'no_page' };
    }

    return { reason: 'error' };
  } catch {
    return { reason: 'error' };
  }
};

export const readActiveWindowTitle = async (
  sandbox: Sandbox,
): Promise<string | undefined> => {
  try {
    const execution = await sandbox.commands.run(
      'xdotool getactivewindow getwindowname 2>/dev/null',
      { timeoutMs: 10_000 },
    );

    const title = (execution.stdout ?? '').trim();

    return title.length ? title : undefined;
  } catch {
    return undefined;
  }
};
