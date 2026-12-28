import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const scheduleWakeUp = jest.fn().mockResolvedValue(undefined);
const changeWakeUp = jest.fn().mockResolvedValue(true);
const candidate = { id: 'c1' } as never;

const build = () => {
  registerCandidateLane({ scheduleWakeUp, changeWakeUp } as never);

  return new ToolCallingAgents(
    { getWorkspaceIdFromToken: async () => 'w1' } as never,
    {} as never,
  );
};

describe('set_reminder in the candidate chat', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should wake this same chat with the note', async () => {
    await expect(
      build().setReminder(
        { note: 'Check back', inMinutes: 60 },
        candidate,
        'token',
      ),
    ).resolves.toContain('Reminder set');
    expect(scheduleWakeUp).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'chat_follow_up', note: 'Check back' }),
    );
  });

  it('should close a pending follow-up without setting a new one', async () => {
    await build().setReminder(
      { reminderId: 'interview_reminder_1h:1', isDone: true },
      candidate,
      'token',
    );

    expect(changeWakeUp).toHaveBeenCalledWith(
      expect.objectContaining({ reminderId: 'interview_reminder_1h:1' }),
    );
    expect(scheduleWakeUp).not.toHaveBeenCalled();
  });

  it('should let the model correct a bad time in the same turn', async () => {
    const agents = build();

    await expect(
      agents.setReminder(
        { note: 'a', at: '2027-01-05T10:00:00' },
        candidate,
        'token',
      ),
    ).resolves.toContain('offset');
    await agents.setReminder({ note: 'a', inMinutes: 5 }, candidate, 'token');

    expect(scheduleWakeUp).toHaveBeenCalledTimes(1);
  });
});
