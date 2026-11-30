// What a suspended run is waiting for. TIME resumes on its own; EVENT needs a
// record change; ANSWER needs a person to answer a pausing tool call.
export type PendingWakeUpCondition =
  | { type: 'TIME'; resumeAt: string }
  | {
      type: 'EVENT';
      objectNameSingular: string;
      action: string;
      recordId: string;
      updatedFields?: string[];
      timeoutAt?: string;
    }
  | { type: 'ANSWER'; toolCallId: string };

export type PausingToolStatus = 'pending' | 'answered' | 'skipped';
