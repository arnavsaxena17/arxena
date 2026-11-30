import { type Sandbox } from '@e2b/desktop';

import { COMPUTER_SESSION_METADATA_KEY } from 'src/engine/core-modules/computer/constants/computer-session-metadata-key.constant';
import { getOrCreateComputerSandbox } from 'src/engine/core-modules/computer/drivers/utils/get-or-create-computer-sandbox.util';

type SandboxApiMock = {
  list: jest.Mock;
  connect: jest.Mock;
  kill: jest.Mock;
  create?: jest.Mock;
};

type ListedSandbox = { sandboxId: string; metadata: Record<string, string> };

const apiKey = 'test-api-key';
const sessionId = 'workspace-1:thread-1';
const timeoutMs = 120_000;
const idleTimeoutMs = 300_000;
// The resolver keeps the desktop alive for the larger of the two.
const aliveTimeoutMs = 300_000;

const paginatorOf = (items: ListedSandbox[]) => {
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

const buildSandboxApi = (
  overrides: Partial<SandboxApiMock> = {},
): { api: typeof Sandbox; mock: SandboxApiMock } => {
  const mock: SandboxApiMock = {
    list: jest.fn(() => paginatorOf([])),
    connect: jest.fn(),
    kill: jest.fn().mockResolvedValue(true),
    ...overrides,
  };

  return { api: mock as unknown as typeof Sandbox, mock };
};

const buildFakeSandbox = () =>
  ({
    setTimeout: jest.fn().mockResolvedValue(undefined),
    kill: jest.fn().mockResolvedValue(undefined),
  }) as unknown as Sandbox;

const createSandbox = jest.fn();

const listedSandbox = (
  sandboxId: string,
  tag: string = sessionId,
): ListedSandbox => ({
  sandboxId,
  metadata: { [COMPUTER_SESSION_METADATA_KEY]: tag },
});

const resolve = (
  api: typeof Sandbox,
  mock: SandboxApiMock,
): ReturnType<typeof getOrCreateComputerSandbox> => {
  mock.create = createSandbox;
  return getOrCreateComputerSandbox({
    sandboxApi: api,
    apiKey,
    sessionId,
    timeoutMs,
    idleTimeoutMs,
    createSandbox: (_sandboxApi, _apiKey, sandboxSessionId, timeout) => {
      createSandbox(sandboxSessionId, timeout);

      return Promise.resolve(buildFakeSandbox());
    },
  });
};

describe('getOrCreateComputerSandbox', () => {
  beforeEach(() => {
    createSandbox.mockReset();
  });

  it('reuses the running desktop for the session and extends its timeout', async () => {
    const sandbox = buildFakeSandbox();
    const { api, mock } = buildSandboxApi({
      list: jest.fn(() => paginatorOf([listedSandbox('sbx-1')])),
      connect: jest.fn().mockResolvedValue(sandbox),
    });

    const result = await resolve(api, mock);

    expect(result).toEqual({ sandbox, isReused: true });
    expect(mock.list).toHaveBeenCalledWith({
      apiKey,
      query: {
        state: ['running', 'paused'],
        metadata: { [COMPUTER_SESSION_METADATA_KEY]: sessionId },
      },
    });
    expect(mock.connect).toHaveBeenCalledWith('sbx-1', { apiKey });
    expect(sandbox.setTimeout).toHaveBeenCalledWith(aliveTimeoutMs);
    expect(createSandbox).not.toHaveBeenCalled();
    expect(mock.kill).not.toHaveBeenCalled();
  });

  it('creates a desktop tagged with its own session key when none exists', async () => {
    const { api, mock } = buildSandboxApi({
      list: jest.fn(() => paginatorOf([])),
    });

    const result = await resolve(api, mock);

    expect(result.isReused).toBe(false);
    expect(createSandbox).toHaveBeenCalledWith(sessionId, aliveTimeoutMs);
    expect(mock.connect).not.toHaveBeenCalled();
  });

  it('reaps duplicate desktops and keeps a single one', async () => {
    const keep = buildFakeSandbox();
    const { api, mock } = buildSandboxApi({
      list: jest.fn(() =>
        paginatorOf([
          listedSandbox('sbx-keep'),
          listedSandbox('sbx-dup-1'),
          listedSandbox('sbx-dup-2'),
        ]),
      ),
      connect: jest.fn().mockResolvedValue(keep),
    });

    const result = await resolve(api, mock);

    expect(result).toEqual({ sandbox: keep, isReused: true });
    expect(mock.kill).toHaveBeenCalledWith('sbx-dup-1', { apiKey });
    expect(mock.kill).toHaveBeenCalledWith('sbx-dup-2', { apiKey });
    expect(mock.kill).not.toHaveBeenCalledWith('sbx-keep', { apiKey });
    expect(createSandbox).not.toHaveBeenCalled();
  });

  it('creates a fresh desktop when connecting to the existing one fails', async () => {
    const { api, mock } = buildSandboxApi({
      list: jest.fn(() => paginatorOf([listedSandbox('sbx-dead')])),
      connect: jest.fn().mockRejectedValue(new Error('sandbox not found')),
    });

    const result = await resolve(api, mock);

    expect(result.isReused).toBe(false);
    expect(createSandbox).toHaveBeenCalledTimes(1);
  });

  it('never reuses a desktop tagged for another session', async () => {
    const { api, mock } = buildSandboxApi({
      // A loose server-side metadata match could surface another tenant's
      // desktop — it must be ignored, never connected to or reaped.
      list: jest.fn(() =>
        paginatorOf([listedSandbox('sbx-foreign', 'workspace-2:thread-9')]),
      ),
    });

    const result = await resolve(api, mock);

    expect(result.isReused).toBe(false);
    expect(mock.connect).not.toHaveBeenCalled();
    expect(mock.kill).not.toHaveBeenCalled();
    expect(createSandbox).toHaveBeenCalledTimes(1);
  });

  it('kills a connected desktop and creates fresh when refreshing its timeout fails', async () => {
    const stale = {
      setTimeout: jest
        .fn()
        .mockRejectedValue(new Error('timeout refresh failed')),
      kill: jest.fn().mockResolvedValue(undefined),
    } as unknown as Sandbox;
    const { api, mock } = buildSandboxApi({
      list: jest.fn(() => paginatorOf([listedSandbox('sbx-stale')])),
      connect: jest.fn().mockResolvedValue(stale),
    });

    const result = await resolve(api, mock);

    expect(result.isReused).toBe(false);
    expect(stale.setTimeout).toHaveBeenCalledWith(aliveTimeoutMs);
    expect(mock.kill).toHaveBeenCalledWith('sbx-stale', { apiKey });
    expect(createSandbox).toHaveBeenCalledTimes(1);
  });
});
