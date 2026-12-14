import { type CandidateWakeUpKind } from 'twenty-shared/arx';

export type AgentTaskWakeJobData = {
  workspaceId: string;
  taskId: string;
  // ISO dueAt the job was queued for; a task with another dueAt skips it
  dueAt: string;
};

export type CandidateWakeJobData = {
  workspaceId: string;
  candidateId: string;
  kind: CandidateWakeUpKind;
  // ISO time of the wake-up entry in candidateFlags.wakeUps
  at: string;
};

// A burst of candidate news is buffered per thread and drained by one job, so
// sixty screening completions become one turn instead of sixty.
export type CandidateNewsTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
};

export type DeliverResumedWhatsappTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  // ISO time the resumed turn started; only text written after it is sent
  since: string;
};
