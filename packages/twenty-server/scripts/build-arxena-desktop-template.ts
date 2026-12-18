// Builds the E2B desktop template used by the computer tool: the stock desktop
// plus the Arxena Chrome extension policy and the Naukri Launcher.
//
// Run: E2B_API_KEY=... npx tsx packages/twenty-server/scripts/build-arxena-desktop-template.ts

import { Template, defaultBuildLogger } from 'e2b';

const EXTENSION_ID = 'dhoknlmmllpjeginebedikkanghoonoo';
const CHROME_DESKTOP_FILE = '/usr/share/applications/google-chrome.desktop';
const POLICY_DIR = '/etc/opt/chrome/policies/managed';

// Naukri's own update server. www.naukri.com rejects non-browser downloads.
const NAUKRI_FEED = 'https://static.naukimg.com/s/7/111/linux/x64';
const NAUKRI_DIR = '/opt/naukri-launcher';
const NAUKRI_LAUNCHER_WRAPPER = '/usr/local/bin/naukri-launcher';
const CHROME_WRAPPER = '/usr/local/bin/google-chrome';

const NAUKRI_ENTRY = [
  '[Desktop Entry]',
  'Name=Naukri Launcher',
  `Exec=${NAUKRI_LAUNCHER_WRAPPER} %U`,
  `Icon=${NAUKRI_DIR}/current.png`,
  'Type=Application',
  'Terminal=false',
  'StartupWMClass=Naukri Launcher',
  'MimeType=x-scheme-handler/naukri-recruiter;',
  'Categories=Office;',
].join('\n');

const policy = JSON.stringify({
  ExtensionSettings: {
    [EXTENSION_ID]: {
      installation_mode: 'force_installed',
      update_url: 'https://clients2.google.com/service/update2/crx',
      toolbar_pin: 'force_pinned',
    },
  },
});

// The launcher opens the logged-in recruiter portal by shelling out to
// `google-chrome "<url>"`. Without this wrapper that call starts a second
// Chrome with the default profile, which the driver's CDP port cannot see.
const chromeWrapper = `#!/bin/bash
exec /usr/bin/google-chrome --user-data-dir=/tmp/computer-profile --remote-debugging-port=9222 --remote-allow-origins=* --no-first-run --no-default-browser-check --no-sandbox "$@"
`;

// The launcher is an Electron app, so it exposes its own CDP port. The driver
// reads the launcher window over this port while it is in front.
const launcherWrapper = `#!/bin/bash
exec ${NAUKRI_DIR}/current --remote-debugging-port=9223 --remote-allow-origins=* --no-sandbox "$@"
`;

export const template = Template()
  .fromTemplate('desktop')
  .runCmd(
    [
      // Chrome reads machine policy from here on Linux.
      `mkdir -p ${POLICY_DIR}`,
      `echo '${policy}' > ${POLICY_DIR}/arxena.json`,
      `chmod 644 ${POLICY_DIR}/arxena.json`,
      // E2B's stock launcher starts Chrome with --disable-extensions. Remove it.
      `sed -i 's/ --disable-extensions//g' ${CHROME_DESKTOP_FILE}`,
      // The stock launcher also ignores the URL in desktop.launch('google-chrome', url).
      `sed -i -E '/^Exec=/{/%U/!s/$/ %U/}' ${CHROME_DESKTOP_FILE}`,
      // Fail the build if the launcher still disables extensions.
      `! grep -q -- '--disable-extensions' ${CHROME_DESKTOP_FILE}`,
    ],
    { user: 'root' },
  )
  .runCmd(
    [
      // Download the current release and check it against Naukri's published SHA-512.
      `curl -fsS --retry 3 -o /tmp/naukri.yml ${NAUKRI_FEED}/latest-linux.yml`,
      `curl -fsS --retry 3 -o /tmp/naukri.AppImage ${NAUKRI_FEED}/naukri-launcher.AppImage`,
      `test "$(openssl dgst -sha512 -binary /tmp/naukri.AppImage | base64 -w0)" = "$(sed -n 's/^sha512: //p' /tmp/naukri.yml)"`,
      // Unpack it, so it does not need FUSE 2 to run.
      'chmod +x /tmp/naukri.AppImage',
      'cd /tmp && /tmp/naukri.AppImage --appimage-extract > /dev/null',
      `rm -rf ${NAUKRI_DIR} && mv /tmp/squashfs-root ${NAUKRI_DIR}`,
      `chown -R root:root ${NAUKRI_DIR} && chmod -R a+rX ${NAUKRI_DIR}`,
      // Lets the app keep its Chromium sandbox on.
      `chmod 4755 ${NAUKRI_DIR}/chrome-sandbox`,
      // printf would treat the %U in the entry as a format specifier.
      `printf '%s\\n' '${NAUKRI_ENTRY}' > /usr/share/applications/naukri-launcher.desktop`,
      'update-desktop-database /usr/share/applications',
      'rm -f /tmp/naukri.yml /tmp/naukri.AppImage',
    ],
    { user: 'root' },
  )
  .runCmd(
    [
      `printf '%s' '${chromeWrapper}' > ${CHROME_WRAPPER}`,
      `chmod +x ${CHROME_WRAPPER}`,
      `printf '%s' '${launcherWrapper}' > ${NAUKRI_LAUNCHER_WRAPPER}`,
      `chmod +x ${NAUKRI_LAUNCHER_WRAPPER}`,
    ],
    { user: 'root' },
  );

async function main() {
  await Template.build(template, 'arxena-desktop', {
    // Chrome + the Electron launcher + XFCE fit in 4/4; 8/8 doubled the
    // per-second cost for no benefit.
    cpuCount: 4,
    memoryMB: 4096,
    onBuildLogs: defaultBuildLogger(),
  });
}

if (process.argv[1]?.includes('build-arxena-desktop-template')) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
