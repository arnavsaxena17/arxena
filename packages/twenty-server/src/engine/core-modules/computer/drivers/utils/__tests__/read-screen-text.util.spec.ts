import { type Sandbox } from '@e2b/desktop';

import {
  isLauncherWindowActive,
  readScreenText,
} from 'src/engine/core-modules/computer/drivers/utils/read-screen-text.util';

const buildSandbox = (run: jest.Mock) =>
  ({ commands: { run } }) as unknown as Sandbox;

describe('isLauncherWindowActive', () => {
  it('returns true when the active window class belongs to the launcher', async () => {
    const run = jest
      .fn()
      .mockResolvedValue({ exitCode: 0, stdout: '"naukri launcher", "Naukri Launcher"' });
    const sandbox = buildSandbox(run);

    await expect(isLauncherWindowActive(sandbox)).resolves.toBe(true);
  });

  it('returns false when the active window is Chrome', async () => {
    const run = jest
      .fn()
      .mockResolvedValue({ exitCode: 0, stdout: '"google-chrome", "Google-chrome"' });
    const sandbox = buildSandbox(run);

    await expect(isLauncherWindowActive(sandbox)).resolves.toBe(false);
  });

  it('returns false when the window class cannot be read', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    await expect(isLauncherWindowActive(sandbox)).resolves.toBe(false);
  });
});

describe('readScreenText', () => {
  it('reads the launcher page over its own CDP port when the launcher is in front', async () => {
    const run = jest
      .fn()
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: '"naukri launcher", "Naukri Launcher"',
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: 'TITLE:Login\nTEXT_START\nLog in\n',
      });
    const sandbox = buildSandbox(run);

    const result = await readScreenText(sandbox);

    expect(result.text).toBe('Log in');
    const script = Buffer.from(
      (run.mock.calls[1][0] as string).match(/echo (\S+) \| base64 -d/)?.[1] ??
        '',
      'base64',
    ).toString('utf8');
    expect(script).toContain('http://127.0.0.1:9223/json');
  });

  it('reads Chrome over the default CDP port when Chrome is in front', async () => {
    const run = jest
      .fn()
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: '"google-chrome", "Google-chrome"',
      })
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: 'TITLE:Naukri\nTEXT_START\nRecruiter portal\n',
      });
    const sandbox = buildSandbox(run);

    const result = await readScreenText(sandbox);

    expect(result.text).toBe('Recruiter portal');
    const script = Buffer.from(
      (run.mock.calls[1][0] as string).match(/echo (\S+) \| base64 -d/)?.[1] ??
        '',
      'base64',
    ).toString('utf8');
    expect(script).toContain('http://127.0.0.1:9222/json');
  });
});
