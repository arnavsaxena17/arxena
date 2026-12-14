import { computeNightBefore } from 'src/engine/core-modules/recruiter-agent/utils/compute-night-before.util';
import { isWakeableAgentTask } from 'src/engine/core-modules/recruiter-agent/utils/is-wakeable-agent-task.util';
import {
  buildCandidateWakeJobId,
  buildTaskWakeJobId,
  computeDelayMs,
} from 'src/engine/core-modules/recruiter-agent/utils/build-delayed-job-id.util';
import {
  buildWakeUpPrompt,
  findBookedSlotConflict,
  getStageStartRefusal,
  isSlotOffered,
  validateInterviewSlots,
} from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';

const slot = {
  start: '2026-12-15T11:00:00+05:30',
  end: '2026-12-15T11:30:00+05:30',
  timeZone: 'Asia/Kolkata',
};

describe('interview slots', () => {
  it('should match an offered slot written in another format', () => {
    expect(isSlotOffered([slot], '2026-12-15T05:30:00.000Z')).toEqual(slot);
  });

  it('should not match a time that was not offered', () => {
    expect(isSlotOffered([slot], '2026-12-15T06:30:00.000Z')).toBeNull();
  });

  it('should find a slot another candidate already booked', () => {
    expect(findBookedSlotConflict([slot], slot.start)).toEqual(slot);
    expect(findBookedSlotConflict([], slot.start)).toBeNull();
  });
});

describe('computeNightBefore', () => {
  it('should be 20:00 the day before in the interview zone', () => {
    // 11:00 IST on the 15th → 20:00 IST on the 14th = 14:30 UTC
    expect(
      computeNightBefore(
        new Date('2026-12-15T05:30:00.000Z'),
        'Asia/Kolkata',
      ).toISOString(),
    ).toBe('2026-12-14T14:30:00.000Z');
  });

  it('should use the local date, not the UTC date', () => {
    // 01:00 IST on the 15th is still the 14th in UTC
    expect(
      computeNightBefore(
        new Date('2026-12-14T19:30:00.000Z'),
        'Asia/Kolkata',
      ).toISOString(),
    ).toBe('2026-12-14T14:30:00.000Z');
  });
});

describe('buildWakeUpPrompt', () => {
  const wakeUp = {
    at: '2026-12-14T14:30:00.000Z',
    scheduledAt: '2026-12-11T10:00:00.000Z',
  };

  it('should keep the reminder keywords the project prompts already handle', () => {
    expect(
      buildWakeUpPrompt(
        { ...wakeUp, kind: 'interview_reminder_night_before' },
        null,
      ),
    ).toBe('firstInterviewReminder');
    expect(
      buildWakeUpPrompt({ ...wakeUp, kind: 'interview_reminder_1h' }, null),
    ).toBe('secondInterviewReminder');
  });

  it('should tell the candidate the question is still being checked', () => {
    const prompt = buildWakeUpPrompt(
      { ...wakeUp, kind: 'awaiting_human_holding' },
      {
        state: 'awaiting_human',
        question: 'Is relocation paid?',
        askedAt: '2026-12-10T10:00:00.000Z',
      },
    );

    expect(prompt.startsWith('[Arxena]')).toBe(true);
    expect(prompt).toContain('Is relocation paid?');
  });
});

describe('delayed job IDs', () => {
  it('should not contain colons, which BullMQ rejects', () => {
    expect(buildTaskWakeJobId('t1', '2026-12-14T14:30:00.000Z')).toBe(
      `task-wake-t1-${Date.parse('2026-12-14T14:30:00.000Z')}`,
    );
    expect(
      buildCandidateWakeJobId(
        'c1',
        'nudge_no_reply',
        '2026-12-14T14:30:00.000Z',
      ),
    ).not.toContain(':');
  });

  it('should never return a negative delay', () => {
    expect(computeDelayMs('2020-01-01T00:00:00.000Z')).toBe(0);
  });
});

describe('isWakeableAgentTask', () => {
  const task = {
    id: 't1',
    status: 'TODO',
    dueAt: '2026-12-14T14:30:00.000Z',
    createdBy: { source: 'AGENT' },
    deletedAt: null,
  };

  it('should accept an open agent task with a due date', () => {
    expect(isWakeableAgentTask(task)).toBe(true);
  });

  it('should ignore tasks made by people, done or undated', () => {
    expect(
      isWakeableAgentTask({ ...task, createdBy: { source: 'MANUAL' } }),
    ).toBe(false);
    expect(isWakeableAgentTask({ ...task, status: 'DONE' })).toBe(false);
    expect(isWakeableAgentTask({ ...task, dueAt: null })).toBe(false);
  });
});

describe('getStageStartRefusal', () => {
  it('should allow an open conversation', () => {
    expect(
      getStageStartRefusal({
        candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
        candidateFlags: { stopChat: false },
      }),
    ).toBeNull();
  });

  it('should refuse a stopped chat', () => {
    expect(
      getStageStartRefusal({
        candConversationStatus: 'CANDIDATE_IS_KEEN_TO_CHAT',
        candidateFlags: { stopChat: true },
      }),
    ).toBe('stopped');
  });

  it('should refuse a closed conversation even when the chat is not stopped', () => {
    expect(
      getStageStartRefusal({
        candConversationStatus: 'CANDIDATE_OPTED_OUT',
        candidateFlags: { stopChat: false },
      }),
    ).toBe('closed');
  });
});

describe('validateInterviewSlots', () => {
  const now = new Date('2026-12-14T00:00:00.000Z');

  it('should accept a future, non-overlapping set', () => {
    expect(validateInterviewSlots([slot], now)).toBeNull();
  });

  it('should refuse an empty set', () => {
    expect(validateInterviewSlots([], now)).toContain('at least one');
  });

  it('should refuse a slot that ends before it starts', () => {
    expect(
      validateInterviewSlots(
        [{ ...slot, end: '2026-12-15T10:00:00+05:30' }],
        now,
      ),
    ).toContain('ends before it starts');
  });

  it('should refuse a slot in the past', () => {
    expect(
      validateInterviewSlots(
        [
          {
            start: '2026-12-01T11:00:00+05:30',
            end: '2026-12-01T11:30:00+05:30',
            timeZone: 'Asia/Kolkata',
          },
        ],
        now,
      ),
    ).toContain('in the past');
  });

  it('should refuse overlapping slots', () => {
    expect(
      validateInterviewSlots(
        [
          slot,
          {
            start: '2026-12-15T11:15:00+05:30',
            end: '2026-12-15T11:45:00+05:30',
            timeZone: 'Asia/Kolkata',
          },
        ],
        now,
      ),
    ).toContain('overlap');
  });
});
