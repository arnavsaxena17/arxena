import { randomBytes } from 'node:crypto';

import { type Sandbox } from '@e2b/desktop';

const CHROME_WRAPPER_PATH = '/usr/local/bin/google-chrome';
const NAUKRI_LAUNCHER_BINARY = '/opt/naukri-launcher/current';
const NAUKRI_LAUNCHER_WRAPPER_PATH = '/usr/local/bin/naukri-launcher';
const NAUKRI_LAUNCHER_DESKTOP_FILE =
  '/usr/share/applications/naukri-launcher.desktop';

// The launcher opens the logged-in recruiter portal by shelling out to
// `google-chrome "<url>"`. Without this wrapper that call starts a second
// Chrome with the default profile, which the driver's CDP port cannot see.
const CHROME_WRAPPER = `#!/bin/bash
exec /usr/bin/google-chrome --user-data-dir=/tmp/computer-profile --remote-debugging-port=9222 --remote-allow-origins=* --no-first-run --no-default-browser-check --no-sandbox "$@"
`;

// The launcher is an Electron app, so it exposes its own CDP port. The driver
// reads the launcher window over this port while it is in front.
const NAUKRI_LAUNCHER_WRAPPER = `#!/bin/bash
exec ${NAUKRI_LAUNCHER_BINARY} --remote-debugging-port=9223 --remote-allow-origins=* --no-sandbox "$@"
`;

const encode = (content: string) => Buffer.from(content, 'utf8').toString('base64');

// Every E2B sandbox boots with the same MAC and hostname. Naukri Launcher
// reports both as the device identity, so two users' desktops would look like
// the same machine. Give each new desktop its own locally administered MAC and
// hostname before the launcher starts.
export const randomizeComputerDeviceIdentity = async (
  sandbox: Sandbox,
): Promise<void> => {
  const macOctets = randomBytes(5);
  const mac = `02:${Array.from(macOctets, (octet) =>
    octet.toString(16).padStart(2, '0'),
  ).join(':')}`;
  const hostname = `arx-${randomBytes(4).toString('hex')}`;

  await sandbox.commands
    .run(
      `sudo ip link set dev eth0 address ${mac} 2>/dev/null || true; ` +
        `sudo hostname ${hostname} 2>/dev/null || true`,
      { timeoutMs: 15_000 },
    )
    .catch(() => undefined);
};

export const installChromeWrapper = async (
  sandbox: Sandbox,
): Promise<void> => {
  const encoded = encode(CHROME_WRAPPER);

  await sandbox.commands
    .run(
      `echo ${encoded} | base64 -d | sudo tee ${CHROME_WRAPPER_PATH} >/dev/null && ` +
        `sudo chmod +x ${CHROME_WRAPPER_PATH}`,
      { timeoutMs: 15_000 },
    )
    .catch(() => undefined);
};

export const installNaukriLauncherWrapper = async (
  sandbox: Sandbox,
): Promise<void> => {
  const encoded = encode(NAUKRI_LAUNCHER_WRAPPER);

  await sandbox.commands
    .run(
      `test -x ${NAUKRI_LAUNCHER_BINARY} || exit 0; ` +
        `echo ${encoded} | base64 -d | sudo tee ${NAUKRI_LAUNCHER_WRAPPER_PATH} >/dev/null && ` +
        `sudo chmod +x ${NAUKRI_LAUNCHER_WRAPPER_PATH} && ` +
        `test -f ${NAUKRI_LAUNCHER_DESKTOP_FILE} && ` +
        `sudo sed -i 's|^Exec=.*|Exec=${NAUKRI_LAUNCHER_WRAPPER_PATH} %U|' ${NAUKRI_LAUNCHER_DESKTOP_FILE} && ` +
        `sudo update-desktop-database /usr/share/applications`,
      { timeoutMs: 20_000 },
    )
    .catch(() => undefined);
};

// Runs once when a desktop is created. Reused desktops keep the identity and
// wrappers they were created with.
export const prepareComputerDesktop = async (
  sandbox: Sandbox,
): Promise<void> => {
  await randomizeComputerDeviceIdentity(sandbox);
  await installChromeWrapper(sandbox);
  await installNaukriLauncherWrapper(sandbox);
};
