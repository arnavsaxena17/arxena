// BullMQ rejects custom job IDs containing ':', so times go in as epoch ms
export const buildTaskWakeJobId = (taskId: string, dueAt: string): string =>
  `task-wake-${taskId}-${new Date(dueAt).getTime()}`;

export const buildCandidateWakeJobId = (
  candidateId: string,
  kind: string,
  at: string,
): string => `cand-wake-${candidateId}-${kind}-${new Date(at).getTime()}`;

export const computeDelayMs = (at: string, now: number = Date.now()): number =>
  Math.max(0, new Date(at).getTime() - now);
