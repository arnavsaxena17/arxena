import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const TASK_ID = 'b96a9369-19a2-44fc-a8eb-7b890840b204';

const build = () => {
  const cache = {
    setIfAbsent: jest.fn().mockResolvedValue(true),
    del: jest.fn().mockResolvedValue(undefined),
  };
  const messageQueueService = { add: jest.fn().mockResolvedValue(undefined) };
  const task = {
    id: TASK_ID,
    title: 'Chase Rohit',
    status: 'TODO',
    dueAt: new Date(Date.now() + 60 * 60 * 1000),
    deletedAt: null,
    createdBy: { source: 'AGENT', workspaceMemberId: 'wm1' },
  };
  const taskRepository = {
    findOne: jest.fn().mockResolvedValue(task),
  };
  const taskTargetRepository = { find: jest.fn().mockResolvedValue([]) };
  const globalWorkspaceOrmManager = {
    executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
      callback(),
    getRepository: jest.fn(async (_workspaceId: string, name: string) =>
      name === 'task' ? taskRepository : taskTargetRepository,
    ),
  };
  const whatsappAgentService = {
    runAgentTurn: jest.fn().mockResolvedValue({ delivered: true }),
  };
  const whatsappAgentRouterService = {
    routeToProject: jest.fn().mockResolvedValue({ threadId: 'thread-1' }),
  };
  const userWorkspaceRepository = {
    findOne: jest.fn().mockResolvedValue({ id: 'uw1', userId: 'u1' }),
  };
  const workspaceRepository = { find: jest.fn().mockResolvedValue([]) };
  const dataSource = {
    query: jest.fn().mockResolvedValue([{ userId: 'u1' }]),
  };

  const service = new AgentTaskWakeService(
    messageQueueService as never,
    globalWorkspaceOrmManager as never,
    whatsappAgentService as never,
    whatsappAgentRouterService as never,
    userWorkspaceRepository as never,
    workspaceRepository as never,
    dataSource as never,
    cache as never,
  );

  return {
    service,
    cache,
    messageQueueService,
    whatsappAgentService,
    task,
  };
};

describe('AgentTaskWakeService dedupe', () => {
  it('should queue one delayed job when the same task and due date are scheduled twice', async () => {
    const { service, cache, messageQueueService, task } = build();

    cache.setIfAbsent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    await service.scheduleWake({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      dueAt: task.dueAt,
    });
    await service.scheduleWake({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      dueAt: task.dueAt,
    });

    expect(messageQueueService.add).toHaveBeenCalledTimes(1);
  });

  it('should release the claim when queueing fails so a retry can schedule', async () => {
    const { service, cache, messageQueueService, task } = build();

    messageQueueService.add.mockRejectedValueOnce(new Error('redis down'));

    await expect(
      service.scheduleWake({
        workspaceId: WORKSPACE_ID,
        taskId: TASK_ID,
        dueAt: task.dueAt,
      }),
    ).rejects.toThrow('redis down');

    expect(cache.del).toHaveBeenCalledTimes(1);
  });

  it('should run the wake turn once when duplicate jobs fire', async () => {
    const { service, cache, whatsappAgentService, task } = build();

    cache.setIfAbsent.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const data = {
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      dueAt: task.dueAt.toISOString(),
    };

    await service.handleWake(data);
    await service.handleWake(data);

    expect(whatsappAgentService.runAgentTurn).toHaveBeenCalledTimes(1);
  });
});
