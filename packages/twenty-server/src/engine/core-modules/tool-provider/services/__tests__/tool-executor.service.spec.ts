import { ToolCategory } from 'twenty-shared/ai';

import { ToolExecutorService } from 'src/engine/core-modules/tool-provider/services/tool-executor.service';

const WORKSPACE_ID = 'workspace-1';

const buildService = ({ hasMember = true } = {}) => {
  const provider = {
    category: ToolCategory.RECRUITER,
    isAvailable: jest.fn().mockResolvedValue(true),
    executeStaticTool: jest.fn().mockResolvedValue({ success: true }),
  };
  const userRepository = {
    findOne: jest.fn().mockResolvedValue({
      id: 'user-1',
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    }),
  };
  const workspaceCacheService = {
    getOrRecompute: jest.fn().mockResolvedValue({
      flatWorkspaceMemberMaps: hasMember
        ? {
            idByUserId: { 'user-1': 'member-1' },
            byId: { 'member-1': { id: 'member-1' } },
          }
        : { idByUserId: {}, byId: {} },
    }),
  };
  const unused = {} as never;
  const service = new ToolExecutorService(
    [provider] as never,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    workspaceCacheService as never,
    userRepository as never,
  );

  return { service, provider, userRepository };
};

const descriptor = {
  name: 'read_attachment_text',
  category: ToolCategory.RECRUITER,
  executionRef: { kind: 'static', toolId: 'read_attachment_text' },
} as never;

const context = {
  workspaceId: WORKSPACE_ID,
  roleId: 'role-1',
  rolePermissionConfig: { unionOf: ['role-1'] },
  userId: 'user-1',
  userWorkspaceId: 'user-workspace-1',
};

describe('ToolExecutorService static tools', () => {
  it('should pass the user auth context when the chat did not provide one', async () => {
    const { service, provider } = buildService();

    await service.dispatch(descriptor, {}, context);

    expect(provider.executeStaticTool).toHaveBeenCalledWith(
      'read_attachment_text',
      {},
      expect.objectContaining({
        authContext: expect.objectContaining({
          type: 'user',
          workspace: { id: WORKSPACE_ID },
          workspaceMemberId: 'member-1',
        }),
      }),
    );
  });

  it('should keep the auth context it was given', async () => {
    const { service, provider, userRepository } = buildService();
    const authContext = { type: 'apiKey' } as never;

    await service.dispatch(descriptor, {}, { ...context, authContext });

    expect(provider.executeStaticTool.mock.calls[0][2].authContext).toBe(
      authContext,
    );
    expect(userRepository.findOne).not.toHaveBeenCalled();
  });

  it('should still run the tool when the user has no workspace member', async () => {
    const { service, provider } = buildService({ hasMember: false });

    await expect(service.dispatch(descriptor, {}, context)).resolves.toEqual({
      success: true,
    });
    expect(
      provider.executeStaticTool.mock.calls[0][2].authContext,
    ).toBeUndefined();
  });

  it('should surface a database failure while loading the user', async () => {
    const { service, userRepository } = buildService();

    userRepository.findOne.mockRejectedValue(new Error('connection lost'));

    await expect(service.dispatch(descriptor, {}, context)).rejects.toThrow(
      'connection lost',
    );
  });
});
