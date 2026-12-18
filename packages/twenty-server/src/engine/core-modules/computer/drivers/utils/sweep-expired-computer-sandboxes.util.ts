import { type Sandbox } from '@e2b/desktop';

import { isDefined } from 'twenty-shared/utils';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';

type SandboxApi = typeof Sandbox;

// E2B retains paused desktops indefinitely, so abandoned sessions need an age bound.
// The metadata filter is what keeps this from reclaiming code interpreter
// sandboxes, which are tagged with a different key.
export const sweepExpiredComputerSandboxes = async (
  sandboxApi: SandboxApi,
  apiKey: string,
  maxAgeMs: number,
): Promise<number> => {
  const paginator = sandboxApi.list({
    apiKey,
    query: { state: ['running', 'paused'] },
  });

  const sandboxes: Awaited<ReturnType<typeof paginator.nextItems>> = [];

  while (paginator.hasNext) {
    sandboxes.push(...(await paginator.nextItems()));
  }

  const expiredBefore = Date.now() - maxAgeMs;

  const expiredSandboxes = sandboxes.filter(
    (sandbox) =>
      isDefined(sandbox.metadata?.[COMPUTER_SESSION_METADATA_KEY]) &&
      // endAt is the sandbox's expiry/pause time, so a session extended with
      // setTimeout survives the sweep. It comes back as an ISO string at runtime.
      new Date(sandbox.endAt).getTime() < expiredBefore,
  );

  await Promise.all(
    expiredSandboxes.map((sandbox) =>
      sandboxApi.kill(sandbox.sandboxId, { apiKey }).catch(() => undefined),
    ),
  );

  return expiredSandboxes.length;
};
