import { type CandidateWakeUpKind } from 'twenty-shared/arx';

export type AgentTaskWakeJobData = {
  workspaceId: string;
  taskId: string;
  // ISO dueAt the job was queued for; a task with another dueAt skips it
  dueAt: string;
  // Simulator mode: the lab is the transport, so the wake runs in the lab
  // context and its outbound is captured.
  simulation?: boolean;
  phone?: string | null;
};

export type ProjectReviewJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  projectId: string;
};

export type ScoreCandidateCvJobData = {
  workspaceId: string;
  projectId: string;
  candidateId: string;
};

export type CandidateWakeJobData = {
  workspaceId: string;
  candidateId: string;
  kind: CandidateWakeUpKind;
  // ISO time of the wake-up entry in candidateFlags.wakeUps
  at: string;
  simulation?: boolean;
  phone?: string | null;
};

// A burst of candidate news is buffered per thread and drained by one job, so
// sixty screening completions become one turn instead of sixty.
export type CandidateNewsTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  timesPostponed?: number;
  simulation?: boolean;
  phone?: string | null;
};

export type DeliverResumedWhatsappTurnJobData = {
  workspaceId: string;
  userWorkspaceId: string;
  threadId: string;
  // ISO time the resumed turn started; only text written after it is sent
  since: string;
  // Simulator mode: the lab is the transport, so the reply is captured and
  // sent to the lab phone rather than a bound userWorkspace number.
  simulation?: boolean;
  phone?: string | null;
};
