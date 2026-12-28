import { Sandbox, SandboxNotFoundError } from '@e2b/desktop';

import { E2BComputerDriver } from 'src/engine/core-modules/computer/drivers/e2b-computer.driver';
import { getOrCreateComputerSandbox } from 'src/engine/core-modules/computer/drivers/utils/get-or-create-computer-sandbox.util';

jest.mock('@e2b/desktop', () => ({
  Sandbox: { list: jest.fn(() => ({ hasNext: false })) },
  SandboxNotFoundError: class SandboxNotFoundError extends Error {},
}));
jest.mock(
  'src/engine/core-modules/computer/drivers/utils/get-or-create-computer-sandbox.util',
);

const IDLE_TIMEOUT_MS = 300_000;
const resolveSandbox = jest.mocked(getOrCreateComputerSandbox);

const buildSandbox = () => ({
  setTimeout: jest.fn().mockResolvedValue(undefined),
  commands: { run: jest.fn().mockResolvedValue({ exitCode: 0, stdout: 'hi' }) },
  files: { read: jest.fn() },
  stream: { start: jest.fn().mockResolvedValue(undefined) },
  getHost: () => 'desktop.e2b.app',
});

const useSandbox = (sandbox: ReturnType<typeof buildSandbox>) =>
  resolveSandbox.mockResolvedValueOnce({
    sandbox: sandbox as unknown as Sandbox,
    isReused: true,
  });

const buildDriver = () =>
  new E2BComputerDriver({
    apiKey: 'key',
    timeoutMs: 120_000,
    idleTimeoutMs: IDLE_TIMEOUT_MS,
  });

const runCommand = (driver: E2BComputerDriver, sessionId = 'session-1') =>
  driver.execute({ action: 'exec', command: 'echo hi' }, { sessionId });

describe('E2BComputerDriver session connections', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resolveSandbox.mockReset();
  });

  afterEach(() => jest.useRealTimers());

  it('should return an explicitly exported download as a file', async () => {
    const sandbox = buildSandbox();
    const path = '/home/user/Downloads/CV.doc';
    const content = Buffer.alloc(512);
    Buffer.from('d0cf11e0a1b11ae1', 'hex').copy(content);

    useSandbox(sandbox);
    sandbox.commands.run
      .mockResolvedValueOnce({ exitCode: 0, stdout: `ARX_OUTPUT_FILE:${path}` })
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: `${path}\n${content.length}`,
      });
    sandbox.files.read.mockResolvedValueOnce(content);

    const result = await buildDriver().execute(
      { action: 'exec', command: `printf 'ARX_OUTPUT_FILE:%s\\n' '${path}'` },
      { sessionId: 'session-1' },
    );

    expect(sandbox.files.read).toHaveBeenCalledWith(path, { format: 'bytes' });
    expect(result.files).toEqual([
      { filename: 'CV.doc', content, mimeType: 'application/x-cfb' },
    ]);
  });

  it('should reject a file outside Downloads before reading any bytes', async () => {
    const sandbox = buildSandbox();

    useSandbox(sandbox);
    sandbox.commands.run
      .mockResolvedValueOnce({
        exitCode: 0,
        stdout: 'ARX_OUTPUT_FILE:/etc/passwd',
      })
      .mockRejectedValueOnce(new Error('path check failed'));

    const result = await buildDriver().execute(
      { action: 'exec', command: "printf 'ARX_OUTPUT_FILE:%s\\n' /etc/passwd" },
      { sessionId: 'session-1' },
    );

    expect(result.error).toContain('sandbox Downloads folder');
    expect(sandbox.files.read).not.toHaveBeenCalled();
  });

  it('should look the desktop up once and keep refreshing its timeout', async () => {
    const sandbox = buildSandbox();
    const driver = buildDriver();

    useSandbox(sandbox);
    await runCommand(driver);
    const second = await runCommand(driver);

    expect(resolveSandbox).toHaveBeenCalledTimes(1);
    expect(sandbox.setTimeout).toHaveBeenCalledWith(IDLE_TIMEOUT_MS);
    expect(second.streamUrl).toContain('https://desktop.e2b.app/vnc.html');
  });

  it('should never share a desktop between sessions', async () => {
    const driver = buildDriver();
    const other = buildSandbox();

    useSandbox(buildSandbox());
    await runCommand(driver, 'session-1');
    useSandbox(other);
    await runCommand(driver, 'session-2');

    expect(resolveSandbox).toHaveBeenCalledTimes(2);
    expect(other.commands.run).toHaveBeenCalledTimes(1);
  });

  it('should look the desktop up again once it may have paused', async () => {
    const driver = buildDriver();

    useSandbox(buildSandbox());
    await runCommand(driver);
    jest.advanceTimersByTime(IDLE_TIMEOUT_MS / 2);
    useSandbox(buildSandbox());
    await runCommand(driver);

    expect(resolveSandbox).toHaveBeenCalledTimes(2);
  });

  it('should repeat the action on a new desktop when the old one is gone', async () => {
    const gone = buildSandbox();
    const replacement = buildSandbox();
    const driver = buildDriver();

    useSandbox(gone);
    await runCommand(driver);
    gone.setTimeout.mockRejectedValue(new SandboxNotFoundError('gone'));
    useSandbox(replacement);
    const result = await runCommand(driver);

    expect(replacement.commands.run).toHaveBeenCalledTimes(1);
    expect(result.error).toBeUndefined();
  });

  it('should not repeat the action when only the refresh fails', async () => {
    const sandbox = buildSandbox();
    const driver = buildDriver();

    useSandbox(sandbox);
    await runCommand(driver);
    sandbox.setTimeout.mockRejectedValue(new Error('rate limited'));
    await runCommand(driver);

    expect(sandbox.commands.run).toHaveBeenCalledTimes(2);
    expect(resolveSandbox).toHaveBeenCalledTimes(1);

    // The unrefreshed connection is not trusted for the next action
    useSandbox(buildSandbox());
    await runCommand(driver);
    expect(resolveSandbox).toHaveBeenCalledTimes(2);
  });

  it('should forget the desktop when the session is released', async () => {
    const driver = buildDriver();

    useSandbox(buildSandbox());
    await runCommand(driver);
    await driver.releaseSession('session-1');
    useSandbox(buildSandbox());
    await runCommand(driver);

    expect(resolveSandbox).toHaveBeenCalledTimes(2);
  });

  it('should click without waiting for the pointer to move', async () => {
    const sandbox = buildSandbox();

    useSandbox(sandbox);
    await buildDriver().execute(
      { action: 'click', x: 600, y: 400 },
      { sessionId: 'session-1' },
    );

    expect(sandbox.commands.run.mock.calls[0][0]).toBe(
      'xdotool mousemove 600 400 click 1',
    );
  });
});
