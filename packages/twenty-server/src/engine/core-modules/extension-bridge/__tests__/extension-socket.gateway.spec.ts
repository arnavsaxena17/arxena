import { ExtensionSocketGateway } from 'src/engine/core-modules/extension-bridge/extension-socket.gateway';

const setup = () => {
  const values = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const redis = {
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (values.has(key)) {
        return null;
      }

      values.set(key, value);

      return 'OK';
    },
    sadd: async (key: string, id: string) =>
      sets.set(key, (sets.get(key) ?? new Set()).add(id)),
    srem: async (key: string, id: string) => sets.get(key)?.delete(id),
    scard: async (key: string) => sets.get(key)?.size ?? 0,
    publish: jest.fn(),
  };
  const gateway = new ExtensionSocketGateway(
    { validateToken: async () => ({ workspaceMemberId: 'member' }) } as never,
    { getClient: () => redis } as never,
  );
  const connect = async (token: string) => {
    const client = {
      id: `socket-${token}`,
      data: {},
      handshake: { query: { token, userId: 'member', client: 'sandbox' } },
      join: jest.fn(),
      emit: jest.fn(),
      disconnect: jest.fn(),
      to: () => ({ emit: jest.fn() }),
    };

    await gateway.handleConnection(client as never);

    return client;
  };

  return { gateway, connect, redis, values };
};

describe('ExtensionSocketGateway sandboxes', () => {
  it('should tell the sandboxes of one member apart by their token', async () => {
    const { gateway, connect, redis } = setup();

    await gateway.registerSandboxToken('token-a', 'a');
    const client = await connect('token-a');

    expect(client.join).toHaveBeenCalledWith('extension-member:sandbox:a');
    expect(await gateway.hasSandboxExtension('member', 'a')).toBe(true);
    expect(await gateway.hasSandboxExtension('member', 'b')).toBe(false);
    expect(await gateway.emitToSandbox('member', 'open', {}, 'b')).toBe(false);
    expect(await gateway.emitToSandbox('member', 'open', {}, 'a')).toBe(true);
    expect(JSON.parse(redis.publish.mock.calls[0][1])).toMatchObject({
      naukriAccountId: 'a',
    });

    gateway.handleDisconnect(client as never);
    await Promise.resolve();

    expect(await gateway.hasSandboxExtension('member', 'a')).toBe(false);
  });

  it('should keep a sandbox without an account in the member room', async () => {
    const { gateway, connect } = setup();
    const client = await connect('unknown');

    expect(client.join).toHaveBeenCalledWith('extension-member:sandbox');
    expect(await gateway.hasSandboxExtension('member')).toBe(true);
  });

  it('should refuse one token for two accounts and never store it in clear', async () => {
    const { gateway, values } = setup();

    expect(await gateway.registerSandboxToken('same', 'a')).toBe(true);
    expect(await gateway.registerSandboxToken('same', 'a')).toBe(true);
    expect(await gateway.registerSandboxToken('same', 'b')).toBe(false);
    expect([...values.keys()].join()).not.toContain('same');
  });
});
