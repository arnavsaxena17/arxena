import { type Sandbox } from '@e2b/desktop';

import { startComputerStream } from 'src/engine/core-modules/computer/drivers/utils/start-computer-stream.util';

const buildSandbox = (start: jest.Mock) =>
  ({
    getHost: (port: number) => `${port}-sandbox-id.e2b.app`,
    stream: { start },
  }) as unknown as Sandbox;

const EXPECTED_URL =
  'https://6080-sandbox-id.e2b.app/vnc.html?autoconnect=true&resize=scale';

describe('startComputerStream', () => {
  it('should return the viewer url when the stream starts', async () => {
    const start = jest.fn().mockResolvedValue(undefined);

    await expect(startComputerStream(buildSandbox(start))).resolves.toBe(
      EXPECTED_URL,
    );
    expect(start).toHaveBeenCalledWith({ port: 6080 });
  });

  it('should return the viewer url when the stream is already running', async () => {
    const start = jest
      .fn()
      .mockRejectedValue(new Error('Stream is already running'));

    await expect(startComputerStream(buildSandbox(start))).resolves.toBe(
      EXPECTED_URL,
    );
  });

  it('should return undefined when the stream cannot start', async () => {
    const start = jest
      .fn()
      .mockRejectedValue(new Error('Could not start noVNC server'));

    await expect(
      startComputerStream(buildSandbox(start)),
    ).resolves.toBeUndefined();
  });
});
