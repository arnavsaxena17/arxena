import { type Sandbox } from '@e2b/desktop';

// Chrome must be started with remote debugging for the DOM text path. Without it
// we fall back to the window title, which is coarser but still text (no image
// tokens). The script is base64-encoded so no shell quoting can mangle it.
const CHROME_CDP_PORT = 9222;
// Naukri Launcher is an Electron app with its own debugging port. When its
// window is in front, the page the agent needs to read lives there, not in
// Chrome.
const LAUNCHER_CDP_PORT = 9223;

// Picks the page to work on: the launcher's port when its window is in front,
// Chrome's otherwise. It runs inside the script because every separate command
// costs a round trip to the sandbox.
export const SELECT_ACTIVE_PAGE_SCRIPT = `
import json
import subprocess
import sys
import urllib.request

def read_window(command):
    try:
        return subprocess.check_output(
            command, stderr=subprocess.DEVNULL, timeout=5
        ).decode("utf-8", "ignore").strip()
    except Exception:
        return ""

window_id = read_window(["xdotool", "getactivewindow"])
active_title = read_window(["xdotool", "getwindowname", window_id]) if window_id else ""
window_class = read_window(["xprop", "-id", window_id, "WM_CLASS"]) if window_id else ""
launcher_active = "naukri" in window_class.lower()
port = ${LAUNCHER_CDP_PORT} if launcher_active else ${CHROME_CDP_PORT}

print("WINDOW:" + active_title)
if launcher_active:
    print("LAUNCHER_ACTIVE")

try:
    targets = json.load(urllib.request.urlopen("http://127.0.0.1:%d/json" % port, timeout=5))
except Exception:
    print("CDP_UNAVAILABLE")
    sys.exit(0)

pages = [target for target in targets if target.get("type") == "page"]
if not pages:
    print("CDP_NO_PAGE")
    sys.exit(0)

# Extensions can open their own tabs, so the first page in the target list is
# not necessarily the one in front. Match the active window title instead.
page = pages[0]
if active_title:
    for candidate in pages:
        title = candidate.get("title") or ""
        if title and active_title.startswith(title):
            page = candidate
            break
`;

const DOM_TEXT_SCRIPT = `${SELECT_ACTIVE_PAGE_SCRIPT}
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
  isLauncherActive?: boolean;
  // Why the text path produced nothing, so the caller can tell the model which
  // action to use instead of silently returning an empty string
  reason?: 'cdp_unavailable' | 'no_websocket' | 'no_page' | 'error';
};

const readLine = (stdout: string, prefix: string): string | undefined => {
  const value = stdout
    .split('\n')
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();

  return value?.length ? value : undefined;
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

export const readScreenText = async (
  sandbox: Sandbox,
  // Waiting inside the command saves the round trip a separate sleep costs
  settleMs = 0,
): Promise<ScreenTextResult> => {
  const encodedScript = Buffer.from(DOM_TEXT_SCRIPT, 'utf8').toString('base64');

  try {
    const execution = await sandbox.commands.run(
      `sleep ${settleMs / 1_000}; echo ${encodedScript} | base64 -d | python3 -`,
      { timeoutMs: settleMs + 20_000 },
    );

    const stdout = execution.stdout ?? '';
    const text = extractVisibleText(stdout);
    // Page text can contain anything, so status lines are only read before it
    const status = stdout.split('TEXT_START')[0];
    const screen = {
      windowTitle: readLine(status, 'TITLE:') ?? readLine(status, 'WINDOW:'),
      isLauncherActive: status.includes('\nLAUNCHER_ACTIVE\n'),
    };

    if (text.length > 0) {
      return { ...screen, text };
    }

    if (status.includes('CDP_UNAVAILABLE')) {
      return { ...screen, reason: 'cdp_unavailable' };
    }

    if (status.includes('CDP_NO_WEBSOCKET')) {
      return { ...screen, reason: 'no_websocket' };
    }

    if (status.includes('CDP_NO_PAGE')) {
      return { ...screen, reason: 'no_page' };
    }

    return { ...screen, reason: 'error' };
  } catch {
    return { reason: 'error' };
  }
};
