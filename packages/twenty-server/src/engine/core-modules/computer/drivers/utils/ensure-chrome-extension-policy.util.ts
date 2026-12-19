import { type Sandbox } from '@e2b/desktop';

const CHROME_POLICY_DIR = '/etc/opt/chrome/policies/managed';
const CHROME_POLICY_FILE = `${CHROME_POLICY_DIR}/arxena.json`;
const CHROME_UPDATE_URL = 'https://clients2.google.com/service/update2/crx';

// Chrome 137+ ignores --load-extension on branded builds, so the only reliable
// way to install an extension is the enterprise force-install policy. The
// policy is read at browser start, so it must be written before Chrome launches.
// An empty list clears any policy baked into the template.
export const ensureChromeExtensionPolicy = async (
  sandbox: Sandbox,
  extensionIds: string[],
): Promise<void> => {
  const policy = JSON.stringify(
    extensionIds.length === 0
      ? {}
      : {
          ExtensionInstallForcelist: extensionIds.map(
            (extensionId) => `${extensionId};${CHROME_UPDATE_URL}`,
          ),
        },
  );
  const encodedPolicy = Buffer.from(policy, 'utf8').toString('base64');

  await sandbox.commands.run(
    `sudo mkdir -p ${CHROME_POLICY_DIR} && ` +
      `echo ${encodedPolicy} | base64 -d | sudo tee ${CHROME_POLICY_FILE} >/dev/null`,
    { timeoutMs: 30_000 },
  );
};

// The extension is fetched from the Web Store on first launch, so it is not
// present the moment the debugging port opens. Poll the CDP target list until
// its service worker shows up, bounded so a blocked Web Store cannot hang the
// action.
export const waitForChromeExtensions = async (
  sandbox: Sandbox,
  extensionIds: string[],
  cdpPort: number,
  timeoutMs = 30_000,
): Promise<boolean> => {
  if (extensionIds.length === 0) {
    return true;
  }

  const patterns = extensionIds
    .map((extensionId) => `chrome-extension://${extensionId}/`)
    .join('|');
  const attempts = Math.max(1, Math.ceil(timeoutMs / 1_000));

  try {
    await sandbox.commands.run(
      `for attempt in $(seq 1 ${attempts}); do ` +
        `curl -s --max-time 2 http://127.0.0.1:${cdpPort}/json 2>/dev/null | ` +
        `grep -Eq '${patterns}' && exit 0; sleep 1; done; exit 1`,
      { timeoutMs: timeoutMs + 15_000 },
    );

    return true;
  } catch {
    return false;
  }
};
