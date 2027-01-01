import { WhatsappAgentRouterService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';

const workspaceId = '11111111-1111-4111-8111-111111111111';
const userWorkspaceId = 'user-workspace-id';
const deskThreadId = 'desk-thread-id';

const buildService = ({
  decisionsService,
  dataSource,
  agentMessageLogService,
}: {
  decisionsService?: Record<string, unknown>;
  dataSource?: Record<string, unknown>;
  agentMessageLogService?: Record<string, unknown>;
} = {}) => {
  const agentChatService = {
    getOrCreateProjectThread: jest
      .fn()
      .mockResolvedValue({ id: 'project-thread-id' }),
    createThread: jest.fn().mockResolvedValue({ id: 'new-desk-thread-id' }),
  };
  const messageLog = {
    findOutboundByExternalMessageId: jest.fn().mockResolvedValue(null),
    findLatestForRecruiter: jest.fn().mockResolvedValue(null),
    ...agentMessageLogService,
  };
  const decisions = {
    isConfigured: jest.fn().mockReturnValue(true),
    evaluate: jest.fn(),
    ...decisionsService,
  };
  const userWorkspaceRepository = {
    update: jest.fn().mockResolvedValue(undefined),
  };
  const ds = {
    query: jest.fn().mockResolvedValue([]),
    ...dataSource,
  };

  const service = new WhatsappAgentRouterService(
    agentChatService as never,
    messageLog as never,
    decisions as never,
    userWorkspaceRepository as never,
    ds as never,
  );

  return { service, agentChatService, messageLog, decisions, ds };
};

const userWorkspace = {
  id: userWorkspaceId,
  whatsappActiveThreadId: deskThreadId,
} as never;

const projectRows = [
  {
    id: 'project-a',
    name: 'Sales Head Pune',
    searchName: 'sales head pune',
  },
  {
    id: 'project-b',
    name: 'CFO Search',
    searchName: 'cfo search',
  },
];

describe('WhatsappAgentRouterService', () => {
  const buildServiceWithProjects = (
    rows: { id: string; name: string; searchName: string | null }[],
  ) =>
    buildService({
      decisionsService: { isConfigured: jest.fn().mockReturnValue(false) },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return rows.filter((row) => row.id === args[0]);
          }

          return sql.includes('FROM "workspace_') ? rows : [];
        }),
      },
    });

  it('should route by project name when the project has no search name', async () => {
    const { service } = buildServiceWithProjects([
      { id: 'project-c', name: 'Plant Manager', searchName: null },
    ]);

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'any update on plant manager?',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('name_match');
    expect(route.project?.id).toBe('project-c');
  });

  it('should not route to the Desk project when the text contains the word desk', async () => {
    const { service } = buildServiceWithProjects([
      { id: 'desk-project', name: 'Desk', searchName: null },
    ]);

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'any update on the help desk manager?',
      replyToMessageId: null,
    });

    expect(route.routedBy).not.toBe('name_match');
  });

  it('routes a swipe-reply to the replied message project without calling decisions', async () => {
    const { service, messageLog, decisions } = buildService({
      agentMessageLogService: {
        findOutboundByExternalMessageId: jest.fn().mockResolvedValue({
          projectId: 'project-a',
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'what about this?',
      replyToMessageId: 'wamid-1',
    });

    expect(route.routedBy).toBe('swipe_reply');
    expect(route.project?.id).toBe('project-a');
    expect(decisions.evaluate).not.toHaveBeenCalled();
    expect(messageLog.findOutboundByExternalMessageId).toHaveBeenCalled();
  });

  it('should run a command in the project of the message it replies to', async () => {
    const { service } = buildService({
      agentMessageLogService: {
        findOutboundByExternalMessageId: jest.fn().mockResolvedValue({
          projectId: 'project-a',
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          // Another project has an open question, which used to win
          if (sql.includes('pendingToolCallId')) {
            return [{ id: 'pending-thread-id', projectId: 'project-b' }];
          }

          return sql.includes('WHERE id = $1')
            ? projectRows.filter((row) => row.id === args[0])
            : [];
        }),
      },
    });

    const route = await service.resolveCommandThread({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      replyToMessageId: 'wamid-1',
    });

    expect(route.project?.id).toBe('project-a');
  });

  it('routes to a pending question thread before any decision call', async () => {
    const { service, decisions } = buildService({
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('pendingToolCallId')) {
            return [{ id: 'pending-thread-id', projectId: 'project-b' }];
          }
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'yes',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('pending_question');
    expect(route.threadId).toBe('pending-thread-id');
    expect(decisions.evaluate).not.toHaveBeenCalled();
  });

  it.each([
    [
      'another project it is sure about',
      'CFO Search: start the chats',
      'project-b',
      0.8,
      'decision',
      'project-b',
    ],
    [
      'the asking project',
      'start with Naukri',
      'project-a',
      0.9,
      'pending_question',
      'project-a',
    ],
    [
      'another project it only guesses at',
      'the finance one',
      'project-b',
      0.8,
      'pending_question',
      'project-a',
    ],
  ])(
    'with a question open, a message the model reads as about %s goes there',
    async (_label, text, choice, probability, routedBy, projectId) => {
      const { service } = buildService({
        decisionsService: {
          evaluate: jest.fn().mockResolvedValue({
            answers: {
              project: {
                type: 'choice',
                choice,
                probabilities: { [choice]: probability },
              },
            },
          }),
        },
        dataSource: {
          query: jest.fn(async (sql: string, args: string[] = []) => {
            if (sql.includes('"pendingToolCallId"')) {
              return [
                {
                  id: 'waiting-thread',
                  projectId: 'project-a',
                  question: 'Which source first?',
                },
              ];
            }

            return sql.includes('WHERE id = $1')
              ? projectRows.filter((row) => row.id === args[0])
              : projectRows;
          }),
        },
      });

      const route = await service.route({
        workspaceId,
        userWorkspace,
        recruiterId: 'recruiter-id',
        text,
        replyToMessageId: null,
      });

      expect(route.routedBy).toBe(routedBy);
      expect(route.project?.id).toBe(projectId);
    },
  );

  it('routes an exact single project name match when the decision model has no answer', async () => {
    const { service } = buildService({
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'any update on sales head pune?',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('name_match');
    expect(route.project?.id).toBe('project-a');
  });

  it('uses the decision model when it is confident', async () => {
    const { service, decisions } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockResolvedValue({
          model: 'typesafe/jev-1.14',
          answers: {
            project: {
              type: 'choice',
              choice: 'project-b',
              probabilities: {
                'project-b': 0.9,
                'project-a': 0.05,
                desk: 0.05,
              },
            },
          },
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'the finance leadership role',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('decision');
    expect(route.project?.id).toBe('project-b');
    expect(decisions.evaluate).toHaveBeenCalledTimes(1);
  });

  it('keeps a brief on the focused project when it mentions another project name in passing', async () => {
    const rows = [
      {
        id: 'ceo-project',
        name: 'Modern Metalcast — CEO',
        searchName: 'CEO — Modern Metalcast — Sanand',
      },
      {
        id: 'operations-project',
        name: 'Operations Head',
        searchName: 'Operations Head - Insulator / Glass / Cement - India',
      },
    ];
    const { service } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockResolvedValue({
          answers: {
            project: {
              type: 'choice',
              choice: 'ceo-project',
              probabilities: { 'ceo-project': 0.98, desk: 0.02 },
            },
          },
        }),
      },
      agentMessageLogService: {
        findLatestForRecruiter: jest.fn().mockResolvedValue({
          projectId: 'ceo-project',
          createdAt: new Date().toISOString(),
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return rows.filter((row) => row.id === args[0]);
          }

          return sql.includes('FROM "workspace_') ? rows : [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'Company : Modern Metalcast Role : CEO Reportees : Operations Head, Quality, HR',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('decision');
    expect(route.project?.id).toBe('ceo-project');
  });

  it('takes a new requirement to the desk even when it names a project', async () => {
    const { service } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockResolvedValue({
          model: 'typesafe/jev-1.14',
          answers: {
            project: {
              type: 'choice',
              choice: 'desk',
              probabilities: { desk: 0.95, 'project-a': 0.03 },
            },
          },
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string) =>
          sql.includes('FROM "workspace_') ? projectRows : [],
        ),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'new role, like sales head pune but for Chennai',
      replyToMessageId: null,
    });

    expect(route).toMatchObject({ routedBy: 'decision', project: null });
  });

  it('falls back to focus when the decision model is not confident', async () => {
    const { service } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockResolvedValue({
          model: 'typesafe/jev-1.14',
          answers: {
            project: {
              type: 'choice',
              choice: 'project-b',
              probabilities: {
                'project-b': 0.4,
                'project-a': 0.35,
                desk: 0.25,
              },
            },
          },
        }),
      },
      agentMessageLogService: {
        findLatestForRecruiter: jest.fn().mockResolvedValue({
          projectId: 'project-a',
          createdAt: new Date().toISOString(),
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'something ambiguous',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('focus');
    expect(route.project?.id).toBe('project-a');
  });

  it('stays with the focused project when another one is only fairly likely', async () => {
    const { service } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockResolvedValue({
          model: 'typesafe/jev-1.14',
          answers: {
            project: {
              type: 'choice',
              choice: 'project-b',
              probabilities: {
                'project-b': 0.8,
                'project-a': 0.35,
                desk: 0.25,
              },
            },
          },
        }),
      },
      agentMessageLogService: {
        findLatestForRecruiter: jest.fn().mockResolvedValue({
          projectId: 'project-a',
          createdAt: new Date().toISOString(),
        }),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'something ambiguous',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('focus');
    expect(route.project?.id).toBe('project-a');
  });

  it('falls back to the deterministic route when decisions are not configured', async () => {
    const { service, decisions } = buildService({
      decisionsService: {
        isConfigured: jest.fn().mockReturnValue(false),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'general question',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('desk');
    expect(decisions.evaluate).not.toHaveBeenCalled();
  });

  it('falls back to the deterministic route when the decision call fails', async () => {
    const { service } = buildService({
      decisionsService: {
        evaluate: jest.fn().mockRejectedValue(new Error('boom')),
      },
      dataSource: {
        query: jest.fn(async (sql: string, args: string[] = []) => {
          if (sql.includes('WHERE id = $1')) {
            return projectRows.filter((row) => row.id === args[0]);
          }
          if (sql.includes('FROM "workspace_')) {
            return projectRows;
          }
          return [];
        }),
      },
    });

    const route = await service.route({
      workspaceId,
      userWorkspace,
      recruiterId: 'recruiter-id',
      text: 'general question',
      replyToMessageId: null,
    });

    expect(route.routedBy).toBe('desk');
  });
});
