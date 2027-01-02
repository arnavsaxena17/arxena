import { CandidateEngagementArx } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/candidate-engagement';
import { OpenAIArxMultiStepClient } from 'src/engine/core-modules/arx-chat/services/llm-agents/arx-multi-step-client';
import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const setConversationStatus = jest.fn().mockResolvedValue(undefined);

const build = () => {
  registerCandidateLane({ setConversationStatus } as never);

  return new ToolCallingAgents(
    { getWorkspaceIdFromToken: async () => 'w1' } as never,
    {} as never,
  );
};

const candidate = { id: 'c1' } as never;

describe('set_conversation_status', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should save the status as set by the candidate chat', async () => {
    await expect(
      build().setConversationStatus(
        { status: 'NEEDS_RECRUITER', reason: 'answered everything' },
        candidate,
        'token',
      ),
    ).resolves.toContain('Saved');
    expect(setConversationStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateIds: ['c1'],
        status: 'NEEDS_RECRUITER',
        source: 'candidate_chat',
      }),
    );
  });

  it.each([
    ['an unknown status', { status: 'HAPPY', reason: 'x' }],
    ['a closing status with no reason', { status: 'CLOSED' }],
  ])('should not save %s', async (_label, inputs) => {
    await build().setConversationStatus(inputs, candidate, 'token');

    expect(setConversationStatus).not.toHaveBeenCalled();
  });

  it('should force the model to save a status it missed', async () => {
    registerCandidateLane({ setConversationStatus } as never);
    jest
      .spyOn(CandidateEngagementArx.prototype, 'getSystemPrompt')
      .mockResolvedValue('system');
    const complete = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                id: 'a',
                type: 'function',
                function: {
                  name: 'set_conversation_status',
                  arguments: '{"status":"TALKING","reason":"Open to a call"}',
                },
              },
            ],
          },
        },
      ],
    });

    await new OpenAIArxMultiStepClient(
      candidate,
      {
        getWorkspaceIdFromToken: async () => 'w1',
        getWorkspaceChatCompletionClient: async () => ({
          model: 'model',
          client: { complete },
        }),
      } as never,
      {} as never,
    ).recordStatus(
      [{ role: 'user', content: 'Sure, we can discuss' }] as never,
      {} as never,
      'token',
    );

    const request = complete.mock.calls[0][0];

    expect(request.tool_choice).toBe('required');
    expect(
      request.tools.map(
        ({ function: { name } }: { function: { name: string } }) => name,
      ),
    ).toEqual(['set_conversation_status']);
    expect(setConversationStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'TALKING',
        source: 'candidate_chat',
      }),
    );
  });
});
