import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// A turn that parks on ask_question writes no assistant text. The poller used
// to wait out the full timeout in that case, so the recruiter got nothing at
// all instead of the question. These tests pin that the question is returned
// as soon as the thread is parked on it.
describe('WhatsappAgentService.waitForReply', () => {
  const threadId = 'thread-id';
  const toolCallId = 'call-1';

  const question = {
    header: 'Project',
    question: 'Which project should this go to?',
    options: [
      { label: 'Create a new project', isRecommended: true },
      { label: 'Existing project' },
    ],
  };

  type WaitForReply = (args: {
    threadId: string;
    since: Date;
  }) => Promise<{ kind: string; text?: string }>;

  const buildService = (query: jest.Mock) =>
    new WhatsappAgentService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { query } as never,
      {} as never,
    ) as never as { waitForReply: WaitForReply };

  const queryFor = ({
    activeStreamId,
    pendingToolCallId,
    parts,
    pendingPartType = 'ask_question',
  }: {
    activeStreamId: string | null;
    pendingToolCallId: string | null;
    parts: Array<{
      type: string;
      textContent: string | null;
      toolOutput?: unknown;
    }>;
    pendingPartType?: 'ask_question' | 'propose_tool_call';
  }) =>
    jest.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('"activeStreamId"')) {
        return [{ activeStreamId }];
      }

      // The pending-question lookup selects from agentMessagePart too, so it
      // is identified by its toolCallId filter rather than the table name.
      if (sql.includes('"toolCallId"')) {
        const typePattern = (params?.[1] as string | undefined) ?? '';

        if (typePattern.includes('propose_tool_call')) {
          return [
            {
              toolOutput: {
                result: {
                  status: 'pending',
                  proposal: {
                    toolName: 'start_candidate_stage',
                    toolLabel: 'Start Candidate Stage',
                    summary: 'Start a candidate chat with Rohit Ner.',
                    arguments: {},
                    template: 'generic',
                  },
                },
              },
            },
          ];
        }

        // The thread is parked on a proposal, so there is no question part
        return pendingPartType === 'propose_tool_call'
          ? []
          : [{ toolOutput: { result: { question } } }];
      }

      if (sql.includes('FROM core."agentMessagePart"')) {
        return parts;
      }

      if (sql.includes('FROM core."agentMessage"')) {
        return [{ id: 'assistant-message-id' }];
      }

      if (sql.includes('"pendingToolCallId"')) {
        return [{ pendingToolCallId }];
      }

      throw new Error(`Unexpected query: ${sql}`);
    });

  // The poller sleeps between reads, and the suite runs on fake timers.
  const runPoller = async (service: { waitForReply: WaitForReply }) => {
    const pending = service.waitForReply({
      threadId,
      since: new Date(Date.now() - 1000),
    });

    await jest.advanceTimersByTimeAsync(2000);

    return pending;
  };

  it('returns the pending question instead of timing out', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: toolCallId,
        parts: [{ type: 'reasoning', textContent: null }],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome.kind).toBe('question');
    expect(outcome.text).toContain('Which project should this go to?');
    expect(outcome.text).toContain('1) Create a new project (recommended)');
  });

  it('returns the assistant text when the turn finished normally', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: null,
        parts: [{ type: 'text', textContent: 'Here is the profile.' }],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome).toEqual({
      kind: 'reply',
      text: 'Here is the profile.',
      files: [],
    });
  });

  // A screenshot the computer tool took is an image file in the tool result.
  // The model saw it; the recruiter on WhatsApp should get it too.
  it('returns screenshots from computer tool results with the reply', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: null,
        parts: [
          {
            type: 'tool-execute_tool',
            textContent: null,
            toolOutput: {
              success: true,
              result: {
                files: [
                  {
                    fileId: 'file-1',
                    filename: 'screen-1.png',
                    mimeType: 'image/png',
                  },
                  {
                    fileId: 'file-2',
                    filename: 'report.pdf',
                    mimeType: 'application/pdf',
                  },
                ],
              },
            },
          },
          { type: 'text', textContent: 'Here is the page.' },
        ],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome).toEqual({
      kind: 'reply',
      text: 'Here is the page.',
      files: [
        {
          fileId: 'file-1',
          filename: 'screen-1.png',
          mimeType: 'image/png',
        },
      ],
    });
  });

  // A proposed call parks the thread the same way a question does. Without a
  // proposal outcome the poller timed out and the thread stayed parked, so
  // every later message was queued behind it.
  it('returns the pending proposal instead of timing out', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: toolCallId,
        parts: [{ type: 'reasoning', textContent: null }],
        pendingPartType: 'propose_tool_call',
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome.kind).toBe('proposal');
    expect(outcome.text).toContain('Start a candidate chat with Rohit Ner.');
    expect(outcome.text).toContain('1) Approve');
  });

  // After focus_project hands the desk conversation to a project thread, the
  // desk turn ends with no text. Without this outcome the poller waited out
  // the timeout and sent "Still working on this" for a turn that was over.
  it('returns handed_over when the desk turn ended after a handover', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: null,
        parts: [
          {
            type: 'tool-focus_project',
            textContent: null,
            toolOutput: {
              success: true,
              result: { projectId: 'project-1', handedOver: true },
            },
          },
        ],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome).toEqual({ kind: 'handed_over' });
  });

  it('returns handed_over when focus_project ran through execute_tool', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: null,
        parts: [
          {
            type: 'tool-execute_tool',
            textContent: null,
            toolOutput: {
              success: true,
              result: { projectId: 'project-1', handedOver: true },
            },
          },
        ],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome).toEqual({ kind: 'handed_over' });
  });

  it('still returns the text when the desk turn wrote a line after a handover', async () => {
    const service = buildService(
      queryFor({
        activeStreamId: null,
        pendingToolCallId: null,
        parts: [
          {
            type: 'tool-focus_project',
            textContent: null,
            toolOutput: { success: true, result: { handedOver: true } },
          },
          { type: 'text', textContent: 'Moved to Backend Engineer.' },
        ],
      }),
    );

    const outcome = await runPoller(service);

    expect(outcome.kind).toBe('reply');
  });
});
