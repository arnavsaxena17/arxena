import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { type Sandbox } from '@e2b/desktop';

import { ASSET_PATH } from 'src/constants/assets-path';
import { ensureChromeExtensionPolicy } from 'src/engine/core-modules/computer/drivers/utils/ensure-chrome-extension-policy.util';

const CHROME_WRAPPER_PATH = '/usr/local/bin/google-chrome';
const CHROME_DESKTOP_FILE = '/usr/share/applications/google-chrome.desktop';
// The stock E2B desktop's xfce4-desktop.xml already points here.
const WALLPAPER_PATH = '/usr/share/backgrounds/xfce/wallpaper.png';
const WALLPAPER_ASSET = path.resolve(
  __dirname,
  path.join(
    ASSET_PATH,
    'engine/core-modules/computer/static/arxena-wallpaper.jpg',
  ),
);
const NAUKRI_LAUNCHER_BINARY = '/opt/naukri-launcher/current';
const NAUKRI_LAUNCHER_WRAPPER_PATH = '/usr/local/bin/naukri-launcher';
const NAUKRI_LAUNCHER_DESKTOP_FILE =
  '/usr/share/applications/naukri-launcher.desktop';

// The launcher opens the logged-in recruiter portal by shelling out to
// `google-chrome "<url>"`. Without this wrapper that call starts a second
// Chrome with the default profile, which the driver's CDP port cannot see.
const CHROME_STEALTH_FLAGS =
  '--disable-blink-features=AutomationControlled --lang=en-IN --window-size=1280,800 ';

const chromeWrapper = (extensionsEnabled: boolean) => `#!/bin/bash
exec /usr/bin/google-chrome ${extensionsEnabled ? '' : '--disable-extensions --disable-component-extensions-with-background-pages '}${CHROME_STEALTH_FLAGS}--user-data-dir=/tmp/computer-profile --remote-debugging-port=9222 --remote-allow-origins=* --no-first-run --no-default-browser-check --no-sandbox "$@"
`;

// The launcher is an Electron app, so it exposes its own CDP port. The driver
// reads the launcher window over this port while it is in front.
const NAUKRI_LAUNCHER_WRAPPER = `#!/bin/bash
exec ${NAUKRI_LAUNCHER_BINARY} --remote-debugging-port=9223 --remote-allow-origins=* --no-sandbox "$@"
`;

const encode = (content: string) =>
  Buffer.from(content, 'utf8').toString('base64');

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
  const fingerprintSeed = randomBytes(4).readUInt32LE(0);

  await sandbox.commands
    .run(
      `sudo ip link set dev eth0 address ${mac} 2>/dev/null || true; ` +
        `sudo hostname ${hostname} 2>/dev/null || true; ` +
        `echo ${fingerprintSeed} > /tmp/computer-stealth-seed 2>/dev/null || true`,
      { timeoutMs: 15_000 },
    )
    .catch(() => undefined);
};

export const installChromeWrapper = async (
  sandbox: Sandbox,
  extensionsEnabled = true,
): Promise<void> => {
  const encoded = encode(chromeWrapper(extensionsEnabled));

  await sandbox.commands
    .run(
      `echo ${encoded} | base64 -d | sudo tee ${CHROME_WRAPPER_PATH} >/dev/null && ` +
        `sudo chmod +x ${CHROME_WRAPPER_PATH} && ` +
        `if test -f ${CHROME_DESKTOP_FILE}; then sudo sed -i -E 's|^Exec=[^ ]+|Exec=${CHROME_WRAPPER_PATH}|; s/ --disable-extensions//g' ${CHROME_DESKTOP_FILE}; fi`,
      { timeoutMs: 15_000 },
    )
    .catch((error: unknown) => {
      if (!extensionsEnabled) {
        throw error;
      }
    });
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

export const installArxenaWallpaper = async (
  sandbox: Sandbox,
): Promise<void> => {
  try {
    const content = await fs.readFile(WALLPAPER_ASSET);

    await sandbox.files.write(
      '/tmp/arxena-wallpaper.jpg',
      content.buffer.slice(
        content.byteOffset,
        content.byteOffset + content.byteLength,
      ) as ArrayBuffer,
    );

    await sandbox.commands.run(
      `sudo cp /tmp/arxena-wallpaper.jpg ${WALLPAPER_PATH} && ` +
        `DISPLAY=:0 xfconf-query -c xfce4-desktop -p /backdrop/screen0/monitorscreen/workspace0/last-image -s ${WALLPAPER_PATH} 2>/dev/null || ` +
        `DISPLAY=:0 xfconf-query -c xfce4-desktop -p /backdrop/screen0/monitorscreen/workspace0/last-image -n -t string -s ${WALLPAPER_PATH} 2>/dev/null || true`,
      { timeoutMs: 15_000 },
    );
  } catch {
    // Wallpaper is cosmetic; a missing asset or xfconf failure must not block the desktop.
  }
};

// Runs once when a desktop is created. Reused desktops keep the identity and
// wrappers they were created with.
export const prepareComputerDesktop = async (
  sandbox: Sandbox,
  extensionsEnabled = true,
): Promise<void> => {
  if (!extensionsEnabled) {
    await ensureChromeExtensionPolicy(sandbox, []);
  }

  await randomizeComputerDeviceIdentity(sandbox);
  await installChromeWrapper(sandbox, extensionsEnabled);
  await installNaukriLauncherWrapper(sandbox);
  await installArxenaWallpaper(sandbox);
};
