import { isNonEmptyString } from '@sniptt/guards';
import {
  parseCandidateFlags,
  type CandidateWakeUp,
  type CandidateWakeUpKind,
} from 'twenty-shared/arx';

import { type TaskTarget } from '@/activities/types/TaskTarget';
import { type Task } from '@/activities/types/Task';

export type PendingBotReminder = {
  id: string;
  at: string;
  who: string;
  text: string;
};

export type AgentTaskTarget = TaskTarget & {
  targetCandidateId?: string | null;
  task: Pick<Task, 'id' | 'title' | 'dueAt' | 'bodyV2' | 'taskTargets'> | null;
};

const DEFAULT_REMINDER_TEXT: Record<CandidateWakeUpKind, string> = {
  interview_reminder_night_before:
    'Remind them that the interview is tomorrow.',
  interview_reminder_1h: 'Remind them that the interview is about to start.',
  chat_follow_up: 'Follow up with the candidate.',
  scheduled_action: 'Follow up with the candidate.',
};

const INTERVIEW_KINDS: CandidateWakeUpKind[] = [
  'interview_reminder_night_before',
  'interview_reminder_1h',
];

// An interview reminder's note holds only the interview details
const describeWakeUp = ({ kind, note }: CandidateWakeUp) =>
  INTERVIEW_KINDS.includes(kind)
    ? [DEFAULT_REMINDER_TEXT[kind], note].filter(isNonEmptyString).join(' ')
    : isNonEmptyString(note)
      ? note
      : DEFAULT_REMINDER_TEXT[kind];

// What the candidate chat itself will do. A stopped chat skips its reminders.
export const getChatReminders = (
  candidateFlags: unknown,
): PendingBotReminder[] => {
  const flags = parseCandidateFlags(candidateFlags);

  if (flags === null || flags.stopChat === true) {
    return [];
  }

  return [
    ...(flags.wakeUps ?? []).map((wakeUp) => ({
      id: `${wakeUp.kind}-${wakeUp.at}`,
      at: wakeUp.at,
      who: 'Candidate chat',
      text: describeWakeUp(wakeUp),
    })),
    ...(flags.laneTurns ?? []).flatMap((turn) =>
      turn.state === 'queued' && isNonEmptyString(turn.sendAfter)
        ? [
            {
              id: turn.turnId,
              at: turn.sendAfter,
              who: 'Candidate chat',
              text: 'Send the message held back overnight.',
            },
          ]
        : [],
    ),
  ];
};

// What the main agent will do. A reminder about a candidate is linked to the
// project too, so other candidates' reminders have to be left out.
export const getAgentReminders = (
  targets: AgentTaskTarget[],
  candidateId: string,
): PendingBotReminder[] => {
  const reminders = new Map<string, PendingBotReminder>();

  for (const { task } of targets) {
    // Without its links there is no telling whose reminder it is
    if (
      task === null ||
      !isNonEmptyString(task.dueAt) ||
      task.taskTargets.length === 0
    ) {
      continue;
    }

    const candidateIds = task.taskTargets
      .map((target) => target.targetCandidateId)
      .filter(isNonEmptyString);
    const isAboutCandidate = candidateIds.includes(candidateId);

    if (candidateIds.length > 0 && !isAboutCandidate) {
      continue;
    }

    reminders.set(task.id, {
      id: task.id,
      at: task.dueAt,
      who: isAboutCandidate ? 'Main agent' : 'Main agent, whole project',
      // A long note is cut in the title and complete in the body
      text: task.bodyV2?.markdown?.trim() || task.title || 'Untitled reminder',
    });
  }

  return [...reminders.values()];
};

export const sortUpcomingReminders = (
  reminders: PendingBotReminder[],
  now: number,
) =>
  reminders
    .filter(({ at }) => new Date(at).getTime() > now)
    .sort(
      (left, right) =>
        new Date(left.at).getTime() - new Date(right.at).getTime(),
    );
