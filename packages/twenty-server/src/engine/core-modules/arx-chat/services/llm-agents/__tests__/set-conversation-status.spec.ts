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
        { status: 'SCREENING_COMPLETE', reason: 'answered everything' },
        candidate,
        'token',
      ),
    ).resolves.toContain('Saved');
    expect(setConversationStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateIds: ['c1'],
        status: 'SCREENING_COMPLETE',
        source: 'candidate_chat',
      }),
    );
  });

  it.each([
    ['an unknown status', { status: 'HAPPY', reason: 'x' }],
    ['a closing status with no reason', { status: 'CONVERSATION_CLOSED' }],
  ])('should not save %s', async (_label, inputs) => {
    await build().setConversationStatus(inputs, candidate, 'token');

    expect(setConversationStatus).not.toHaveBeenCalled();
  });
});
