import { type Sandbox } from '@e2b/desktop';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';
import { sweepExpiredComputerSandboxes } from 'src/engine/core-modules/computer/drivers/utils/sweep-expired-computer-sandboxes.util';

const apiKey = 'test-api-key';
const maxAgeMs = 3_600_000;

const paginatorOf = (items: unknown[]) => {
  let fetched = false;

  return {
    get hasNext() {
      return !fetched;
    },
    nextItems: async () => {
      fetched = true;

      return items;
    },
  };
};

const listedSandbox = (sandboxId: string, endAt: number) => ({
  sandboxId,
  metadata: { [COMPUTER_SESSION_METADATA_KEY]: 'workspace-1:thread-1' },
  endAt: new Date(endAt).toISOString(),
});

describe('sweepExpiredComputerSandboxes', () => {
  it('kills sandboxes whose expiry is older than the bound and keeps extended ones', async () => {
    const now = Date.now();
    const kill = jest.fn().mockResolvedValue(true);
    const api = {
      list: jest.fn(() =>
        paginatorOf([
          listedSandbox('sbx-expired', now - maxAgeMs - 1_000),
          listedSandbox('sbx-extended', now + 60_000),
        ]),
      ),
      kill,
    } as unknown as typeof Sandbox;

    const count = await sweepExpiredComputerSandboxes(api, apiKey, maxAgeMs);

    expect(count).toBe(1);
    expect(kill).toHaveBeenCalledWith('sbx-expired', { apiKey });
    expect(kill).not.toHaveBeenCalledWith('sbx-extended', { apiKey });
  });
});
