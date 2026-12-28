export type ReplyCheckMode = 'off' | 'log' | 'rewrite';

export const REPLY_CHECK_MODES: ReplyCheckMode[] = ['off', 'log', 'rewrite'];

export type ReplyCheckLane = 'candidate' | 'client';

export type ReplyCheckTurn = {
  from: 'us' | 'them' | 'recruiter_instruction' | 'attachment';
  text: string;
};

export type ReplyCheckResult =
  | { status: 'ok' }
  // `problems` are keys of the questions in reply-check.md
  | { status: 'flagged'; problems: string[]; probability: number }
  | { status: 'unchecked'; reason: string };

// `revise` shows the model its draft; `restart` must not, or it copies it
export type ReplyAttempt =
  | { kind: 'revise'; draft: string; note: string }
  | { kind: 'restart'; note: string };

export type ReplyCheckInput = {
  workspaceId: string;
  lane: ReplyCheckLane;
  // Exactly what the person would read
  draft: string;
  // Oldest first, without the draft. Read only when a check runs
  getConversation: () => Promise<ReplyCheckTurn[]> | ReplyCheckTurn[];
  // Asks the lane's model for another reply. The note goes last in the prompt
  write: (attempt: ReplyAttempt) => Promise<string>;
};
