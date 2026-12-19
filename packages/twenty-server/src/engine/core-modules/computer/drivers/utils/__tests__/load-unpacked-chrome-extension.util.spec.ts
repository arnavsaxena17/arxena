import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { type Sandbox } from '@e2b/desktop';

import {
  loadUnpackedChromeExtension,
  UNPACKED_CHROME_EXTENSION_DIR,
  uploadChromeExtensionZip,
} from 'src/engine/core-modules/computer/drivers/utils/load-unpacked-chrome-extension.util';

const buildSandbox = (run: jest.Mock, write?: jest.Mock) =>
  ({ commands: { run }, files: { write } }) as unknown as Sandbox;

describe('uploadChromeExtensionZip', () => {
  it('writes the zip into the sandbox and extracts it', async () => {
    const zipPath = path.join(os.tmpdir(), `arx-extension-${Date.now()}.zip`);
    await fs.writeFile(zipPath, Buffer.from('zip-bytes'));

    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const write = jest.fn().mockResolvedValue({});
    const sandbox = buildSandbox(run, write);

    try {
      await uploadChromeExtensionZip(sandbox, zipPath);

      expect(write).toHaveBeenCalledTimes(1);
      expect(write.mock.calls[0][0]).toBe('/tmp/arx-extension.zip');
      expect(run.mock.calls[0][0]).toContain(UNPACKED_CHROME_EXTENSION_DIR);
      expect(run.mock.calls[0][0]).toContain('zipfile.ZipFile');
    } finally {
      await fs.rm(zipPath, { force: true });
    }
  });

  it('downloads the zip when given an http URL', async () => {
    const fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        new Response(new Uint8Array([1, 2, 3])) as unknown as Response,
      );
    const run = jest.fn().mockResolvedValue({ exitCode: 0, stdout: '' });
    const write = jest.fn().mockResolvedValue({});
    const sandbox = buildSandbox(run, write);

    try {
      await uploadChromeExtensionZip(
        sandbox,
        'https://arxena.com/org-chart-data/arx-crx/dist.zip',
      );

      expect(fetchSpy).toHaveBeenCalledWith(
        'https://arxena.com/org-chart-data/arx-crx/dist.zip',
      );
      expect(write).toHaveBeenCalledTimes(1);
      expect(run.mock.calls[0][0]).toContain('zipfile.ZipFile');
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe('loadUnpackedChromeExtension', () => {
  it('loads the unpacked extension over the browser CDP target', async () => {
    const run = jest.fn().mockResolvedValue({
      exitCode: 0,
      stdout: 'EXTENSION_ID:abcdefghijklmnopabcdefghijklmnop\n',
    });
    const sandbox = buildSandbox(run);

    const id = await loadUnpackedChromeExtension(sandbox, 9222);

    expect(id).toBe('abcdefghijklmnopabcdefghijklmnop');
    const command = run.mock.calls[0][0] as string;
    const encoded = command.match(/echo (\S+) \| base64 -d/)?.[1];
    const script = Buffer.from(encoded ?? '', 'base64').toString('utf8');

    expect(script).toContain('Extensions.loadUnpacked');
    expect(script).toContain(UNPACKED_CHROME_EXTENSION_DIR);
    expect(script).toContain('http://127.0.0.1:9222/json/version');
  });

  it('returns undefined when the extension cannot be loaded', async () => {
    const run = jest.fn().mockResolvedValue({
      exitCode: 0,
      stdout: 'LOAD_ERROR:not allowed\n',
    });
    const sandbox = buildSandbox(run);

    await expect(
      loadUnpackedChromeExtension(sandbox, 9222),
    ).resolves.toBeUndefined();
  });

  it('returns undefined when the command fails', async () => {
    const run = jest.fn().mockRejectedValue(new Error('exit status 1'));
    const sandbox = buildSandbox(run);

    await expect(
      loadUnpackedChromeExtension(sandbox, 9222),
    ).resolves.toBeUndefined();
  });
});
