import { ProjectReviewService } from 'src/engine/core-modules/recruiter-agent/services/project-review.service';

const HOUR_MS = 60 * 60 * 1000;
const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const JOB = {
  workspaceId: WORKSPACE_ID,
  userWorkspaceId: 'uw1',
  projectId: 'p1',
};

const build = ({
  liveProjects = [{ projectId: 'p1', userWorkspaceId: 'uw1' }],
  thread = { pendingToolCallId: null as string | null, updatedAt: new Date() },
  project = { id: 'p1' } as { id: string } | null,
} = {}) => {
  const messageQueueService = { add: jest.fn() };
  const whatsappAgentService = { runAgentTurn: jest.fn() };
  const agentChatService = { skipPendingToolCall: jest.fn() };
  const cache = { setIfAbsent: jest.fn().mockResolvedValue(true) };
  const dataSource = {
    query: jest.fn(async (sql: string) =>
      sql.includes('agentChatThread') ? [thread] : liveProjects,
    ),
  };
  const service = new ProjectReviewService(
    messageQueueService as never,
    whatsappAgentService as never,
    {
      routeToProject: jest.fn().mockResolvedValue({ threadId: 't1', project }),
    } as never,
    agentChatService as never,
    { findOne: jest.fn().mockResolvedValue({ id: 'uw1' }) } as never,
    { find: jest.fn().mockResolvedValue([{ id: WORKSPACE_ID }]) } as never,
    dataSource as never,
    cache as never,
  );

  return {
    service,
    messageQueueService,
    whatsappAgentService,
    agentChatService,
    cache,
  };
};

describe('ProjectReviewService', () => {
  const previous = process.env.PROJECT_REVIEW_ENABLED;

  beforeEach(() => {
    process.env.PROJECT_REVIEW_ENABLED = 'true';
  });

  afterAll(() => {
    if (previous === undefined) {
      delete process.env.PROJECT_REVIEW_ENABLED;
    } else {
      process.env.PROJECT_REVIEW_ENABLED = previous;
    }
  });

  it('should queue nothing unless it is switched on', async () => {
    delete process.env.PROJECT_REVIEW_ENABLED;
    const { service, messageQueueService } = build();

    await expect(service.queueReviews()).resolves.toBe(0);
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should queue one review per live project', async () => {
    const { service, messageQueueService } = build();

    await expect(service.queueReviews()).resolves.toBe(1);
    expect(messageQueueService.add).toHaveBeenCalledWith(
      'ProjectReviewJob',
      JOB,
      { delay: 0 },
    );
  });

  it('should not queue a project another process already claimed', async () => {
    const { service, messageQueueService, cache } = build();

    cache.setIfAbsent.mockResolvedValue(false);

    await expect(service.queueReviews()).resolves.toBe(0);
    expect(messageQueueService.add).not.toHaveBeenCalled();
  });

  it('should wake the agent on the project thread', async () => {
    const { service, whatsappAgentService } = build();

    await service.review(JOB);

    expect(whatsappAgentService.runAgentTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId: 't1',
        text: expect.stringMatching(/^Project review:/),
      }),
    );
  });

  it('should leave a freshly asked question alone', async () => {
    const { service, whatsappAgentService, agentChatService } = build({
      thread: {
        pendingToolCallId: 'call-1',
        updatedAt: new Date(Date.now() - HOUR_MS),
      },
    });

    await service.review(JOB);

    expect(agentChatService.skipPendingToolCall).not.toHaveBeenCalled();
    expect(whatsappAgentService.runAgentTurn).not.toHaveBeenCalled();
  });

  it('should release an old unanswered question and then review', async () => {
    const { service, whatsappAgentService, agentChatService } = build({
      thread: {
        pendingToolCallId: 'call-1',
        updatedAt: new Date(Date.now() - 24 * HOUR_MS),
      },
    });

    await service.review(JOB);

    expect(agentChatService.skipPendingToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: 't1', toolCallId: 'call-1' }),
    );
    expect(whatsappAgentService.runAgentTurn).toHaveBeenCalled();
  });

  it('should not run on the desk when the project is gone', async () => {
    const { service, whatsappAgentService } = build({ project: null });

    await service.review(JOB);

    expect(whatsappAgentService.runAgentTurn).not.toHaveBeenCalled();
  });
});
