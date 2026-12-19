import { type Sandbox } from '@e2b/desktop';

import {
  ensureChromeExtensionPolicy,
  waitForChromeExtensions,
} from 'src/engine/core-modules/computer/drivers/utils/ensure-chrome-extension-policy.util';

const buildSandbox = (run: jest.Mock) =>
  ({ commands: { run } }) as unknown as Sandbox;

describe('ensureChromeExtensionPolicy', () => {
  it('writes a force-install policy for each extension id', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await ensureChromeExtensionPolicy(sandbox, ['abc123']);

    expect(run).toHaveBeenCalledTimes(1);
    const command = run.mock.calls[0][0] as string;
    const encodedPolicy = command.match(/echo (\S+) \| base64 -d/)?.[1];
    const policy = JSON.parse(
      Buffer.from(encodedPolicy ?? '', 'base64').toString('utf8'),
    );

    expect(policy).toEqual({
      ExtensionInstallForcelist: [
        'abc123;https://clients2.google.com/service/update2/crx',
      ],
    });
    expect(command).toContain('/etc/opt/chrome/policies/managed/arxena.json');
  });

  it('clears the policy when no extension ids are configured', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    await ensureChromeExtensionPolicy(sandbox, []);

    expect(run).toHaveBeenCalledTimes(1);
    const command = run.mock.calls[0][0] as string;
    const encodedPolicy = command.match(/echo (\S+) \| base64 -d/)?.[1];
    const policy = JSON.parse(
      Buffer.from(encodedPolicy ?? '', 'base64').toString('utf8'),
    );

    expect(policy).toEqual({});
  });
});

describe('waitForChromeExtensions', () => {
  it('polls the CDP target list for the extension service worker', async () => {
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const sandbox = buildSandbox(run);

    const ready = await waitForChromeExtensions(sandbox, ['abc123'], 9222);

    expect(ready).toBe(true);
    expect(run.mock.calls[0][0]).toContain('chrome-extension://abc123/');
    expect(run.mock.calls[0][0]).toContain('http://127.0.0.1:9222/json');
  });

  it('returns false when the extension never appears', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    const ready = await waitForChromeExtensions(sandbox, ['abc123'], 9222);

    expect(ready).toBe(false);
  });

  it('returns true immediately when no extension ids are configured', async () => {
    const run = jest.fn();
    const sandbox = buildSandbox(run);

    const ready = await waitForChromeExtensions(sandbox, [], 9222);

    expect(ready).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });
});
