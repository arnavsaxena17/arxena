import {
  getAgentReminders,
  getChatReminders,
  sortUpcomingReminders,
  type AgentTaskTarget,
} from '@/candidate-table/utils/pendingBotReminders';

const scheduledAt = '2027-01-02T06:00:00.000Z';

const taskTarget = (
  id: string,
  candidateIds: (string | null)[],
  markdown: string | null = null,
) =>
  ({
    task: {
      id,
      title: `Title ${id}`,
      dueAt: '2027-01-03T06:00:00.000Z',
      bodyV2: { markdown },
      taskTargets: candidateIds.map((targetCandidateId) => ({
        targetCandidateId,
      })),
    },
  }) as unknown as AgentTaskTarget;

describe('pendingBotReminders', () => {
  it('should list the follow-ups and overnight messages of the candidate chat', () => {
    const reminders = getChatReminders({
      wakeUps: [
        {
          kind: 'chat_follow_up',
          at: '2027-01-03T03:30:00.000Z',
          scheduledAt,
          note: 'Ask which slot works',
        },
        {
          kind: 'interview_reminder_1h',
          at: '2027-01-04T03:30:00.000Z',
          scheduledAt,
          note: 'Call with Asha at 10:00',
        },
      ],
      laneTurns: [
        {
          turnId: 'turn-1',
          stage: 'startChat',
          reason: 'answer',
          requestedAt: scheduledAt,
          updatedAt: scheduledAt,
          state: 'queued',
          sendAfter: '2027-01-03T01:40:00.000Z',
        },
      ],
    });

    expect(reminders.map(({ text }) => text)).toEqual([
      'Ask which slot works',
      'Remind them that the interview is about to start. Call with Asha at 10:00',
      'Send the message held back overnight.',
    ]);
  });

  it('should list no chat follow-ups when the chat is stopped', () => {
    expect(
      getChatReminders({
        stopChat: true,
        wakeUps: [{ kind: 'chat_follow_up', at: scheduledAt, scheduledAt }],
      }),
    ).toEqual([]);
  });

  it('should keep this candidate and project reminders, once each, and drop other candidates', () => {
    const own = taskTarget('own', [null, 'candidate-1'], 'Full note');

    expect(
      getAgentReminders(
        [
          own,
          own,
          taskTarget('project', [null]),
          taskTarget('other', [null, 'candidate-2']),
          taskTarget('links missing', []),
        ],
        'candidate-1',
      ).map(({ who, text }) => [who, text]),
    ).toEqual([
      ['Main agent', 'Full note'],
      ['Main agent, whole project', 'Title project'],
    ]);
  });

  it('should show upcoming reminders only, soonest first', () => {
    const reminder = (id: string, at: string) => ({
      id,
      at,
      who: '',
      text: '',
    });

    expect(
      sortUpcomingReminders(
        [
          reminder('later', '2027-01-05T06:00:00.000Z'),
          reminder('past', '2027-01-01T06:00:00.000Z'),
          reminder('soon', '2027-01-03T06:00:00.000Z'),
        ],
        new Date(scheduledAt).getTime(),
      ).map(({ id }) => id),
    ).toEqual(['soon', 'later']);
  });
});
