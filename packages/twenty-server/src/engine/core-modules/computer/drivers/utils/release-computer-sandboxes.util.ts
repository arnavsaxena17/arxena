import { type Sandbox } from '@e2b/desktop';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';

type SandboxApi = typeof Sandbox;

// Kills every desktop tagged for a session — used when a conversation is deleted.
export const releaseComputerSandboxes = async (
  sandboxApi: SandboxApi,
  apiKey: string,
  sessionId: string,
): Promise<void> => {
  const paginator = sandboxApi.list({
    apiKey,
    query: {
      state: ['running', 'paused'],
      metadata: { [COMPUTER_SESSION_METADATA_KEY]: sessionId },
    },
  });

  const sandboxes: Awaited<ReturnType<typeof paginator.nextItems>> = [];

  while (paginator.hasNext) {
    sandboxes.push(...(await paginator.nextItems()));
  }

  await Promise.all(
    sandboxes
      .filter(
        (sandbox) =>
          sandbox.metadata?.[COMPUTER_SESSION_METADATA_KEY] === sessionId,
      )
      .map((sandbox) =>
        sandboxApi.kill(sandbox.sandboxId, { apiKey }).catch(() => undefined),
      ),
  );
};
