import { type Sandbox } from '@e2b/desktop';

import {
  installArxenaWallpaper,
  installChromeWrapper,
  installNaukriLauncherWrapper,
  prepareComputerDesktop,
  randomizeComputerDeviceIdentity,
} from 'src/engine/core-modules/computer/drivers/utils/prepare-computer-desktop.util';

const buildSandbox = (run: jest.Mock, write: jest.Mock = jest.fn()) =>
  ({ commands: { run }, files: { write } }) as unknown as Sandbox;

const decodeWrapper = (command: string): string => {
  const encoded = command.match(/echo (\S+) \| base64 -d/)?.[1];

  return Buffer.from(encoded ?? '', 'base64').toString('utf8');
};

describe('randomizeComputerDeviceIdentity', () => {
  it('sets a locally administered MAC and a random hostname', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await randomizeComputerDeviceIdentity(sandbox);

    const command = run.mock.calls[0][0] as string;

    expect(command).toMatch(
      /sudo ip link set dev eth0 address 02(:[0-9a-f]{2}){5}/,
    );
    expect(command).toMatch(/sudo hostname arx-[0-9a-f]{8}/);
    expect(command).toMatch(/echo \d+ > \/tmp\/computer-stealth-seed/);
  });

  it('gives each desktop a different identity', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await randomizeComputerDeviceIdentity(sandbox);
    await randomizeComputerDeviceIdentity(sandbox);

    expect(run.mock.calls[0][0]).not.toBe(run.mock.calls[1][0]);
  });

  it('does not throw when the sandbox rejects the command', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    await expect(
      randomizeComputerDeviceIdentity(sandbox),
    ).resolves.toBeUndefined();
  });
});

describe('installChromeWrapper', () => {
  it('writes a wrapper that reuses the driver profile and CDP port', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await installChromeWrapper(sandbox);

    const command = run.mock.calls[0][0] as string;
    const wrapper = decodeWrapper(command);

    expect(command).toContain('/usr/local/bin/google-chrome');
    expect(wrapper).toContain('--user-data-dir=/tmp/computer-profile');
    expect(wrapper).toContain('--remote-debugging-port=9222');
    expect(wrapper).toContain('"$@"');
    expect(wrapper).not.toContain('--disable-extensions');
  });

  it('launches Chrome with automation-control and locale flags', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await installChromeWrapper(sandbox);

    const wrapper = decodeWrapper(run.mock.calls[0][0] as string);

    expect(wrapper).toContain('--disable-blink-features=AutomationControlled');
    expect(wrapper).toContain('--lang=en-IN');
  });
});

describe('installNaukriLauncherWrapper', () => {
  it('writes a wrapper with its own CDP port and rewrites the desktop entry', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await installNaukriLauncherWrapper(sandbox);

    const command = run.mock.calls[0][0] as string;
    const wrapper = decodeWrapper(command);

    expect(command).toContain('test -x /opt/naukri-launcher/current');
    expect(wrapper).toContain('--remote-debugging-port=9223');
    expect(command).toContain('Exec=/usr/local/bin/naukri-launcher %U');
    expect(command).toContain('update-desktop-database');
  });

  it('does not throw when the launcher is not installed', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    await expect(
      installNaukriLauncherWrapper(sandbox),
    ).resolves.toBeUndefined();
  });
});

describe('installArxenaWallpaper', () => {
  it('uploads the wallpaper and sets the xfce4 backdrop', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const write = jest.fn().mockResolvedValue(undefined);
    const sandbox = buildSandbox(run, write);

    await installArxenaWallpaper(sandbox);

    expect(write).toHaveBeenCalledWith(
      '/tmp/arxena-wallpaper.jpg',
      expect.any(ArrayBuffer),
    );
    expect(run.mock.calls[0][0]).toContain(
      'sudo cp /tmp/arxena-wallpaper.jpg /usr/share/backgrounds/xfce/wallpaper.png',
    );
    expect(run.mock.calls[0][0]).toContain('xfconf-query -c xfce4-desktop');
    expect(run.mock.calls[0][0]).toContain(
      '/backdrop/screen0/monitorscreen/workspace0/last-image',
    );
  });

  it('does not throw when the sandbox rejects the command', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    await expect(installArxenaWallpaper(sandbox)).resolves.toBeUndefined();
  });
});

describe('prepareComputerDesktop', () => {
  it('should clear the baked policy and disable extensions for launcher-opened Chrome', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });

    await prepareComputerDesktop(buildSandbox(run), false);

    expect(run.mock.calls[0][0]).toContain(
      '/etc/opt/chrome/policies/managed/arxena.json',
    );
    expect(decodeWrapper(run.mock.calls[0][0])).toBe('{}');
    expect(decodeWrapper(run.mock.calls[2][0])).toContain(
      '--disable-extensions',
    );
    expect(run.mock.calls[2][0]).toContain('Exec=/usr/local/bin/google-chrome');
    expect(run.mock.calls[3][0]).toContain('/usr/local/bin/naukri-launcher');
  });

  it('runs identity, chrome wrapper, launcher wrapper and wallpaper setup', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await prepareComputerDesktop(sandbox);

    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[0][0]).toContain('ip link set dev eth0 address');
    expect(run.mock.calls[1][0]).toContain('/usr/local/bin/google-chrome');
    expect(run.mock.calls[2][0]).toContain('/usr/local/bin/naukri-launcher');
    expect(run.mock.calls[3][0]).toContain('xfconf-query -c xfce4-desktop');
  });
});
