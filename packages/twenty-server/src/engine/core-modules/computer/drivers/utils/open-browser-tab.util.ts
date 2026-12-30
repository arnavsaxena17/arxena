import { type Sandbox } from '@e2b/desktop';

import { CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON } from 'src/engine/core-modules/computer/drivers/utils/close-downloaded-profile-tabs.util';
import { COMPUTER_STEALTH_SCRIPT_TEMPLATE } from 'src/engine/core-modules/computer/drivers/utils/computer-stealth.util';

const EXPIRED_LINK_MARKER = 'errcode=linkUnavailable';

export type OpenBrowserTabResult = {
  isReused: boolean;
  isLinkExpired: boolean;
};

const buildOpenTabScript = (args: Record<string, unknown>): string => `
import base64, json, random, re, time, urllib.parse, urllib.request
${CLOSE_DOWNLOADED_PROFILE_TABS_PYTHON}
args = json.loads(base64.b64decode("${Buffer.from(JSON.stringify(args), 'utf8').toString('base64')}"))
base = "http://127.0.0.1:%d/json/" % args["port"]

def call(path, method="GET"):
    return urllib.request.urlopen(urllib.request.Request(base + path, method=method), timeout=10).read()

def list_pages():
    return [target for target in json.loads(call("list")) if target.get("type") == "page"]

existing = None
if args["reuseOpenTab"]:
    existing = next((page for page in list_pages() if page.get("url", "").rstrip("/") == args["url"].rstrip("/")), None)
if existing:
    call("activate/" + existing["id"])
    print("TAB_REUSED")
    raise SystemExit

# A person does not open five tabs in two minutes with identical gaps. Pace
# new tabs with a random pause so the load events are not evenly spaced.
time.sleep(1.2 + random.random() * 2.3)

# Open about:blank first so the per-desktop fingerprint script can be installed
# before the page's own scripts run, then navigate. Without this every E2B
# desktop reports the same canvas/WebGL/audio hash.
opened = json.loads(call("new?about:blank", "PUT"))
try:
    import websocket
    seed = 1
    try:
        with open("/tmp/computer-stealth-seed", "r", encoding="utf-8") as handle:
            seed = int(handle.read().strip() or "1")
    except Exception:
        pass
    stealth = ${JSON.stringify(COMPUTER_STEALTH_SCRIPT_TEMPLATE)}.replace("__SEED__", str(seed & 0xFFFFFFFF))
    connection = websocket.create_connection(opened["webSocketDebuggerUrl"], timeout=30, suppress_origin=True)
    def rpc(message_id, method, params):
        connection.send(json.dumps({"id": message_id, "method": method, "params": params}))
        while True:
            message = json.loads(connection.recv())
            if message.get("id") == message_id:
                return message
    rpc(1, "Page.enable", {})
    rpc(2, "Page.addScriptToEvaluateOnNewDocument", {"source": stealth})
    rpc(3, "Page.navigate", {"url": args["url"]})
    connection.close()
except Exception:
    # No websocket: fall back to a plain tab on the target URL
    call("close/" + opened["id"])
    opened = json.loads(call("new?" + urllib.parse.quote(args["url"], safe=""), "PUT"))

time.sleep(args["settleMs"] / 1000)
close_downloaded_profile_tabs(args["port"])
pages = list_pages()
if any(page["id"] == opened["id"] and "${EXPIRED_LINK_MARKER}" in page.get("url", "") for page in pages):
    print("LINK_EXPIRED")

# Every open is a new tab and nothing closed them: after a few runs the 4 GB
# desktop held 30+ tabs and Chrome stopped answering CDP. Keep the most recently
# used tabs (json/list puts them first).
for page in pages[args["maxOpenTabs"]:]:
    if not re.search("/apply/|/preview|chrome-extension:", page.get("url", "")):
        call("close/" + page["id"])
`;

export const openBrowserTab = async (
  sandbox: Sandbox,
  args: {
    port: number;
    url: string;
    reuseOpenTab: boolean;
    settleMs: number;
    maxOpenTabs: number;
  },
): Promise<OpenBrowserTabResult> => {
  const encodedScript = Buffer.from(buildOpenTabScript(args), 'utf8').toString(
    'base64',
  );
  // A failed open still answers with the screen, which shows what went wrong
  const stdout = await sandbox.commands
    .run(`echo ${encodedScript} | base64 -d | python3 -`, {
      timeoutMs: args.settleMs + 45_000,
    })
    .then((execution) => execution.stdout)
    .catch(() => '');

  return {
    isReused: stdout.includes('TAB_REUSED'),
    isLinkExpired: stdout.includes('LINK_EXPIRED'),
  };
};
