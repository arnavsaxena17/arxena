import { type Sandbox } from '@e2b/desktop';

import { isDefined } from 'twenty-shared/utils';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';

type SandboxApi = typeof Sandbox;

type GetOrCreateComputerSandboxArgs = {
  sandboxApi: SandboxApi;
  apiKey: string;
  sessionId: string;
  timeoutMs: number;
  idleTimeoutMs: number;
  createSandbox: (
    sandboxApi: SandboxApi,
    apiKey: string,
    sessionId: string,
    timeoutMs: number,
  ) => Promise<Sandbox>;
};

const listSandboxesForSession = async (
  sandboxApi: SandboxApi,
  apiKey: string,
  sessionId: string,
) => {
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

  // Re-check the tag client-side so a loose server-side match can never reuse
  // another tenant's desktop
  return sandboxes.filter(
    (sandbox) =>
      sandbox.metadata?.[COMPUTER_SESSION_METADATA_KEY] === sessionId,
  );
};

const connectAndKeepAlive = async (
  sandboxApi: SandboxApi,
  apiKey: string,
  sandboxId: string,
  timeoutMs: number,
): Promise<Sandbox | undefined> => {
  const sandbox = await sandboxApi
    .connect(sandboxId, { apiKey })
    .catch(() => undefined);

  if (!isDefined(sandbox)) {
    return undefined;
  }

  try {
    await sandbox.setTimeout(timeoutMs);

    return sandbox;
  } catch {
    // Couldn't refresh the timeout — pause it instead of leaking a running desktop
    await sandboxApi.kill(sandboxId, { apiKey }).catch(() => undefined);

    return undefined;
  }
};

const killSandboxById = (
  sandboxApi: SandboxApi,
  apiKey: string,
  sandboxId: string,
) => sandboxApi.kill(sandboxId, { apiKey }).catch(() => undefined);

export const getOrCreateComputerSandbox = async ({
  sandboxApi,
  apiKey,
  sessionId,
  timeoutMs,
  idleTimeoutMs,
  createSandbox,
}: GetOrCreateComputerSandboxArgs): Promise<{
  sandbox: Sandbox;
  isReused: boolean;
}> => {
  // The desktop must outlive one action and the idle window before it pauses
  const aliveTimeoutMs = Math.max(timeoutMs, idleTimeoutMs);

  const sessionSandboxes = await listSandboxesForSession(
    sandboxApi,
    apiKey,
    sessionId,
  );

  let reusedSandbox: Sandbox | undefined;
  let reusedSandboxId: string | undefined;

  for (const { sandboxId } of sessionSandboxes) {
    const sandbox = await connectAndKeepAlive(
      sandboxApi,
      apiKey,
      sandboxId,
      aliveTimeoutMs,
    );

    if (isDefined(sandbox)) {
      reusedSandbox = sandbox;
      reusedSandboxId = sandboxId;
      break;
    }
  }

  if (isDefined(reusedSandbox)) {
    await Promise.all(
      sessionSandboxes
        .filter(({ sandboxId }) => sandboxId !== reusedSandboxId)
        .map(({ sandboxId }) => killSandboxById(sandboxApi, apiKey, sandboxId)),
    );

    return { sandbox: reusedSandbox, isReused: true };
  }

  const sandbox = await createSandbox(
    sandboxApi,
    apiKey,
    sessionId,
    aliveTimeoutMs,
  );

  return { sandbox, isReused: false };
};
