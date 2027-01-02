import { RecruiterAgentToolServiceImpl } from 'src/engine/core-modules/recruiter-agent/services/recruiter-agent-tool.service';

const CANDIDATE_ID = '11111111-1111-4111-8111-111111111111';

const build = () => {
  const candidateLaneService = {
    scheduleAction: jest.fn().mockResolvedValue({ at: 'x' }),
    changeWakeUp: jest.fn().mockResolvedValue(true),
  };
  const reminderService = {
    setReminder: jest.fn().mockResolvedValue({ reminderId: 'task-1' }),
    updateReminder: jest.fn().mockResolvedValue(undefined),
    listOpenReminders: jest
      .fn()
      .mockResolvedValue([{ id: 'task-1', title: 'Chase', dueAt: null }]),
  };
  const unused = {} as never;
  const service = new RecruiterAgentToolServiceImpl(
    unused,
    candidateLaneService as never,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    reminderService as never,
    unused,
    unused,
    unused,
    unused,
  );
  const tools = service.generateRecruiterAgentTools({
    workspaceId: 'w1',
    projectId: 'p1',
    actorContext: { workspaceMemberId: 'me' },
  } as never);

  return {
    run: (input: object) =>
      tools.set_reminder.execute?.(input as never, {} as never) as Promise<{
        success: boolean;
      }>,
    candidateLaneService,
    reminderService,
  };
};

describe('set_reminder on the main agent', () => {
  it('should default to the project of the chat', async () => {
    const { run, reminderService } = build();

    await expect(run({ note: 'Chase', inMinutes: 10 })).resolves.toMatchObject({
      success: true,
      result: { reminderId: 'task-1' },
    });
    expect(reminderService.setReminder).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 'p1', recruiterMemberId: 'me' }),
    );
  });

  it('should hand the note to the candidate chat when asked to', async () => {
    const { run, candidateLaneService, reminderService } = build();

    await run({
      note: 'Send the link',
      inMinutes: 60,
      who: 'candidate_chat',
      candidateId: CANDIDATE_ID,
    });

    expect(candidateLaneService.scheduleAction).toHaveBeenCalledWith(
      expect.objectContaining({
        candidateId: CANDIDATE_ID,
        directive: 'Send the link',
      }),
    );
    expect(reminderService.setReminder).not.toHaveBeenCalled();
  });

  it('should close a reminder without needing a time', async () => {
    const { run, reminderService } = build();

    await expect(
      run({ reminderId: 'task-1', isDone: true }),
    ).resolves.toMatchObject({ success: true });
    expect(reminderService.updateReminder).toHaveBeenCalledWith(
      expect.objectContaining({ reminderId: 'task-1', isDone: true }),
    );
  });

  it('should list the open reminders when closing without an id', async () => {
    const { run, reminderService } = build();

    await expect(run({ isDone: true })).resolves.toMatchObject({
      success: false,
      result: [{ reminderId: 'task-1', title: 'Chase' }],
    });
    expect(reminderService.listOpenReminders).toHaveBeenCalledWith({
      workspaceId: 'w1',
      recruiterMemberId: 'me',
    });
    expect(reminderService.updateReminder).not.toHaveBeenCalled();
  });

  it("should close a candidate chat's own follow-up", async () => {
    const { run, candidateLaneService, reminderService } = build();

    await expect(
      run({
        reminderId: 'chat_follow_up:1',
        isDone: true,
        who: 'candidate_chat',
        candidateId: CANDIDATE_ID,
      }),
    ).resolves.toMatchObject({ success: true });
    expect(candidateLaneService.changeWakeUp).toHaveBeenCalledWith(
      expect.objectContaining({ reminderId: 'chat_follow_up:1' }),
    );
    expect(reminderService.updateReminder).not.toHaveBeenCalled();
  });

  it.each([
    ['no note', { inMinutes: 10 }],
    ['no time', { note: 'Chase' }],
    ['closing without an id', { isDone: true }],
    [
      'the candidate chat without a candidate',
      { note: 'x', inMinutes: 5, who: 'candidate_chat' },
    ],
  ])('should refuse %s', async (_label, input) => {
    const { run, reminderService } = build();

    await expect(run(input)).resolves.toMatchObject({ success: false });
    expect(reminderService.setReminder).not.toHaveBeenCalled();
  });
});
