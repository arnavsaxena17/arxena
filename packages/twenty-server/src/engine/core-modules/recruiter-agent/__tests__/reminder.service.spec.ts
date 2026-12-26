import { ReminderService } from 'src/engine/core-modules/recruiter-agent/services/reminder.service';

jest.mock(
  'src/engine/core-modules/record-transformer/utils/transform-rich-text.util',
  () => ({
    transformRichTextValue: async ({ markdown }: { markdown: string }) => ({
      markdown,
      blocknote: '[]',
    }),
  }),
);

const WORKSPACE_ID = '20202020-1c25-4d02-bf25-6aeccf7ea419';
const AT = new Date('2027-01-05T10:00:00.000Z');

const build = ({
  pendingClientReminder = null as string | null,
  isOwnReminder = true,
} = {}) => {
  const taskRepository = {
    save: jest.fn(async (task: object) => ({ id: 'task-1', ...task })),
    softDelete: jest.fn().mockResolvedValue(undefined),
  };
  const taskTargetRepository = { save: jest.fn().mockResolvedValue({}) };
  const agentTaskWakeService = {
    scheduleWake: jest.fn().mockResolvedValue(true),
  };
  const dataSource = {
    query: jest.fn(async (query: string) => {
      if (query.includes('"_candidate"')) {
        return [{ projectId: 'candidate-project' }];
      }

      if (query.includes('"_project"')) {
        return [{ recruiterId: 'project-recruiter' }];
      }

      if (query.includes('"targetClientContactId"')) {
        return pendingClientReminder ? [{ id: pendingClientReminder }] : [];
      }

      return isOwnReminder ? [{ id: 'task-1' }] : [];
    }),
  };

  return {
    service: new ReminderService(
      {
        executeInWorkspaceContext: async (callback: () => Promise<unknown>) =>
          callback(),
        getRepository: async (_workspaceId: string, name: string) =>
          name === 'task' ? taskRepository : taskTargetRepository,
      } as never,
      agentTaskWakeService as never,
      dataSource as never,
    ),
    taskRepository,
    taskTargetRepository,
    agentTaskWakeService,
  };
};

const base = { workspaceId: WORKSPACE_ID, at: AT, note: 'Chase the copy' };

describe('ReminderService', () => {
  it('should create the task, link it to the project and queue the wake', async () => {
    const {
      service,
      taskRepository,
      taskTargetRepository,
      agentTaskWakeService,
    } = build();

    await service.setReminder({
      ...base,
      setBy: 'main_agent',
      recruiterMemberId: 'me',
      projectId: 'p1',
      clientContactId: 'cc1',
    });

    expect(taskRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Chase the copy',
        status: 'TODO',
        dueAt: AT,
        createdBy: expect.objectContaining({
          source: 'AGENT',
          workspaceMemberId: 'me',
        }),
      }),
    );
    expect(taskTargetRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'task-1', targetProjectId: 'p1' }),
    );
    expect(taskTargetRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ targetClientContactId: 'cc1' }),
    );
    expect(agentTaskWakeService.scheduleWake).toHaveBeenCalledTimes(1);
  });

  it("should use the candidate's own project when set from another chat", async () => {
    const { service, taskTargetRepository } = build();

    await service.setReminder({
      ...base,
      setBy: 'main_agent',
      projectId: 'desk',
      candidateId: 'c1',
    });

    expect(taskTargetRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ targetProjectId: 'candidate-project' }),
    );
  });

  it("should wake the project's recruiter for a reminder the client chat set", async () => {
    const { service, taskRepository } = build();

    await service.setReminder({
      ...base,
      setBy: 'client_chat',
      projectId: 'p1',
      clientContactId: 'cc1',
    });

    expect(taskRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        createdBy: expect.objectContaining({
          workspaceMemberId: 'project-recruiter',
        }),
      }),
    );
  });

  it('should move the pending reminder when the client chat sets another', async () => {
    const { service, taskRepository, taskTargetRepository } = build({
      pendingClientReminder: 'task-1',
    });

    await expect(
      service.setReminder({
        ...base,
        setBy: 'client_chat',
        projectId: 'p1',
        clientContactId: 'cc1',
      }),
    ).resolves.toEqual({ reminderId: 'task-1' });

    expect(taskRepository.save).toHaveBeenCalledTimes(1);
    expect(taskRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'task-1', dueAt: AT }),
    );
    expect(taskTargetRepository.save).not.toHaveBeenCalled();
  });

  it('should remove the task when it cannot be linked', async () => {
    const {
      service,
      taskRepository,
      taskTargetRepository,
      agentTaskWakeService,
    } = build();

    taskTargetRepository.save.mockRejectedValue(new Error('no such project'));

    await expect(
      service.setReminder({ ...base, setBy: 'main_agent', projectId: 'p1' }),
    ).rejects.toThrow('no such project');
    expect(taskRepository.softDelete).toHaveBeenCalledWith({ id: 'task-1' });
    expect(agentTaskWakeService.scheduleWake).not.toHaveBeenCalled();
  });

  it('should close a reminder without queueing a wake', async () => {
    const { service, taskRepository, agentTaskWakeService } = build();

    await service.updateReminder({
      workspaceId: WORKSPACE_ID,
      reminderId: 'task-1',
      isDone: true,
    });

    expect(taskRepository.save).toHaveBeenCalledWith({
      id: 'task-1',
      status: 'DONE',
    });
    expect(agentTaskWakeService.scheduleWake).not.toHaveBeenCalled();
  });

  it("should refuse to change a task that is not the agent's reminder", async () => {
    const { service, taskRepository } = build({ isOwnReminder: false });

    await expect(
      service.updateReminder({
        workspaceId: WORKSPACE_ID,
        reminderId: 'task-1',
        at: AT,
      }),
    ).rejects.toThrow('not one of your reminders');
    expect(taskRepository.save).not.toHaveBeenCalled();
  });
});
