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

export type RecruiterAgentTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  text: string;
};

export type DeliverResumedWhatsappTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  // ISO time the resumed turn started; only text written after it is sent
  since: string;
};
