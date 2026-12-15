// Starts one sandbox from the arxena-desktop template and checks the pieces the
// computer tool relies on: the Arxena extension, the Naukri Launcher, the
// launcher's CDP port, and the Chrome wrapper the launcher uses to open the
// logged-in portal.
//
// Run: E2B_API_KEY=... npx tsx packages/twenty-server/scripts/verify-arxena-desktop-template.ts

import { Sandbox } from '@e2b/desktop';

const EXTENSION_DIR =
  '/home/user/.config/google-chrome/Default/Extensions/dhoknlmmllpjeginebedikkanghoonoo';

async function waitFor(
  desktop: Sandbox,
  check: () => Promise<boolean>,
  timeoutMs = 60_000,
) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (await check()) {
      return Math.round((Date.now() - startedAt) / 1000);
    }

    await desktop.wait(1_000);
  }

  return null;
}

function report(name: string, seconds: number | null) {
  console.log(
    seconds === null ? `FAIL: ${name}` : `PASS: ${name} (~${seconds}s)`,
  );

  if (seconds === null) {
    process.exitCode = 1;
  }
}

async function main() {
  const desktop = await Sandbox.create('arxena-desktop', {
    timeoutMs: 240_000,
  });

  try {
    await desktop.launch('google-chrome', 'https://www.naukri.com/recruit/login');
    report(
      'Arxena extension installed',
      await waitFor(desktop, () => desktop.files.exists(EXTENSION_DIR)),
    );

    await desktop.launch('naukri-launcher');
    report(
      'Naukri Launcher window open',
      await waitFor(desktop, async () => {
        const result = await desktop.commands.run(
          "xdotool search --onlyvisible --class 'naukri' || true",
        );

        return result.stdout.trim() !== '';
      }),
    );

    report(
      'Naukri Launcher CDP reachable',
      await waitFor(desktop, async () => {
        const result = await desktop.commands.run(
          'curl -s --max-time 3 http://127.0.0.1:9223/json/version || true',
        );

        return result.stdout.includes('Browser');
      }),
    );

    const wrapper = await desktop.commands.run(
      'test -x /usr/local/bin/google-chrome && echo ok',
    );

    report(
      'Chrome wrapper installed',
      wrapper.stdout.includes('ok') ? 0 : null,
    );
  } finally {
    await desktop.kill();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
