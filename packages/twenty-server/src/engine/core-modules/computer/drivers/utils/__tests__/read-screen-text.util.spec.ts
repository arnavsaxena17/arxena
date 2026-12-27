import { type Sandbox } from '@e2b/desktop';

import {
  readScreenText,
  SELECT_ACTIVE_PAGE_SCRIPT,
} from 'src/engine/core-modules/computer/drivers/utils/read-screen-text.util';

const buildSandbox = (run: jest.Mock) =>
  ({ commands: { run } }) as unknown as Sandbox;

const readWithOutput = (stdout: string) =>
  readScreenText(
    buildSandbox(jest.fn().mockResolvedValue({ exitCode: 0, stdout })),
  );

describe('readScreenText', () => {
  it('should read the page in a single command', async () => {
    const run = jest.fn().mockResolvedValue({
      exitCode: 0,
      stdout:
        'WINDOW:Naukri - Google Chrome\nTITLE:Naukri\nTEXT_START\nRecruiter portal\n',
    });

    await expect(readScreenText(buildSandbox(run), 400)).resolves.toEqual({
      text: 'Recruiter portal',
      windowTitle: 'Naukri',
      isLauncherActive: false,
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0][0]).toMatch(/^sleep 0\.4; /);
  });

  it('should extend the command timeout by the settle time', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });

    await readScreenText(buildSandbox(run), 30_000);

    expect(run.mock.calls[0][1]).toEqual({ timeoutMs: 50_000 });
  });

  it('should report the launcher and its window title when it has no debugging port', async () => {
    await expect(
      readWithOutput(
        'WINDOW:Naukri Launcher\nLAUNCHER_ACTIVE\nCDP_UNAVAILABLE\n',
      ),
    ).resolves.toEqual({
      reason: 'cdp_unavailable',
      windowTitle: 'Naukri Launcher',
      isLauncherActive: true,
    });
  });

  it('should not read status lines out of the page text', async () => {
    const screen = await readWithOutput(
      'WINDOW:Docs\nTITLE:Docs\nTEXT_START\nintro\nLAUNCHER_ACTIVE\nCDP_NO_PAGE\n',
    );

    expect(screen.isLauncherActive).toBe(false);
    expect(screen.text).toContain('CDP_NO_PAGE');
  });

  it('should return an error reason when the command fails', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));

    await expect(readScreenText(buildSandbox(run))).resolves.toEqual({
      reason: 'error',
    });
  });

  it('should use the launcher port only while the launcher is in front', () => {
    expect(SELECT_ACTIVE_PAGE_SCRIPT).toContain(
      'port = 9223 if launcher_active else 9222',
    );
  });
});
