import { promises as fs } from 'node:fs';

import { type Sandbox } from '@e2b/desktop';

export const UNPACKED_CHROME_EXTENSION_DIR = '/tmp/arx-extension';
// The sandbox files API cannot write /tmp; the home folder is the user's
const UNPACKED_CHROME_EXTENSION_ZIP = '/home/user/arx-extension.zip';

// Developer-mode loading: upload the built extension zip and unpack it where
// Chrome can load it as an unpacked extension over CDP. Accepts a local path or
// an http(s) URL (e.g. the S3/CloudFront copy uploaded by arx-crx builds).
export const uploadChromeExtensionZip = async (
  sandbox: Sandbox,
  zipPathOrUrl: string,
): Promise<void> => {
  let content: Uint8Array;

  if (zipPathOrUrl.startsWith('http')) {
    const response = await fetch(zipPathOrUrl);

    if (!response.ok) {
      throw new Error(
        `Failed to download Chrome extension zip: ${response.status}`,
      );
    }

    content = new Uint8Array(await response.arrayBuffer());
  } else {
    content = new Uint8Array(await fs.readFile(zipPathOrUrl));
  }

  await sandbox.files.write(UNPACKED_CHROME_EXTENSION_ZIP, content.buffer);

  await sandbox.commands.run(
    `rm -rf ${UNPACKED_CHROME_EXTENSION_DIR} && ` +
      `mkdir -p ${UNPACKED_CHROME_EXTENSION_DIR} && ` +
      `python3 -c "import zipfile; zipfile.ZipFile('${UNPACKED_CHROME_EXTENSION_ZIP}').extractall('${UNPACKED_CHROME_EXTENSION_DIR}')"`,
    { timeoutMs: 60_000 },
  );
};

// Chrome 137+ ignores --load-extension on branded builds, but the CDP
// Extensions domain still loads unpacked extensions on the browser target.
// The extension is already loaded on a reused desktop, so reuse its id instead
// of reloading and wiping its storage.
export const loadUnpackedChromeExtension = async (
  sandbox: Sandbox,
  cdpPort: number,
): Promise<string | undefined> => {
  const script = `
import json
import sys
import urllib.request
import websocket

try:
    version = json.load(urllib.request.urlopen("http://127.0.0.1:${cdpPort}/json/version", timeout=5))
    ws_url = version.get("webSocketDebuggerUrl")
except Exception as error:
    print("CDP_UNAVAILABLE:" + str(error)[:200])
    sys.exit(0)

if not ws_url:
    print("CDP_NO_BROWSER")
    sys.exit(0)

try:
    connection = websocket.create_connection(ws_url, timeout=30)
except Exception as error:
    print("CDP_ERROR:" + str(error)[:200])
    sys.exit(0)

def call(message_id, method, params=None):
    payload = {"id": message_id, "method": method}
    if params is not None:
        payload["params"] = params
    connection.send(json.dumps(payload))
    while True:
        message = json.loads(connection.recv())
        if message.get("id") == message_id:
            return message

try:
    listed = call(1, "Extensions.getExtensions")
    for extension in listed.get("result", {}).get("extensions", []):
        if extension.get("path") == "${UNPACKED_CHROME_EXTENSION_DIR}":
            if extension.get("enabled", True):
                print("EXTENSION_ID:" + extension.get("id", ""))
                sys.exit(0)
            # A disabled copy (left by chrome.runtime.reload) never runs and
            # loadUnpacked does not re-enable it: uninstall it and load again
            call(3, "Extensions.uninstall", {"id": extension.get("id", "")})

    loaded = call(2, "Extensions.loadUnpacked", {"path": "${UNPACKED_CHROME_EXTENSION_DIR}"})
    if "error" in loaded:
        print("LOAD_ERROR:" + str(loaded["error"].get("message", ""))[:500])
        sys.exit(0)
    print("EXTENSION_ID:" + loaded.get("result", {}).get("id", ""))
except Exception as error:
    print("CDP_ERROR:" + str(error)[:500])
finally:
    connection.close()
`;
  const encoded = Buffer.from(script, 'utf8').toString('base64');

  try {
    const execution = await sandbox.commands.run(
      `echo ${encoded} | base64 -d | python3 -`,
      { timeoutMs: 60_000 },
    );
    const stdout = execution.stdout ?? '';
    const idLine = stdout
      .split('\n')
      .find((line) => line.startsWith('EXTENSION_ID:'));
    const id = idLine?.slice('EXTENSION_ID:'.length).trim();

    return id?.length ? id : undefined;
  } catch {
    return undefined;
  }
};
