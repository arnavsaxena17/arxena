import { parseCandidateFlags } from 'twenty-shared/arx';

export type CandidateNewsSnapshot = {
  id?: string;
  name?: string | null;
  projectId?: string | null;
  status?: string | null;
  candConversationStatus?: string | null;
  candidateFlags?: unknown;
};

// note: one line in the project thread. turn: also wake the agent so it tells
// the recruiter or makes a recruiter task.
export type CandidateNews = {
  kind: 'note' | 'turn';
  line: string;
};

const NOTE_STATUSES: Record<string, string> = {
  INTERESTED: 'is interested',
  NOT_INTERESTED: 'is not interested',
};

const TURN_STATUSES: Record<string, string> = {
  RECRUITER_INTERVIEW: 'moved to recruiter interview',
  CLIENT_INTERVIEW: 'moved to client interview',
};

// The conversation statuses the candidate bot sets. None of them means
// "interview scheduled" or "needs a human"; those come from bookedSlot and
// awaitingHuman in candidateFlags.
const NOTE_CONVERSATION_STATUSES: Record<string, string> = {
  CANDIDATE_IS_KEEN_TO_CHAT: 'is keen to chat',
  CANDIDATE_DECLINED_OPPORTUNITY: 'declined the opportunity',
  CONVERSATION_STARTED_HAS_NOT_RESPONDED: 'has not replied',
  SHARED_JD_HAS_NOT_RESPONDED: 'has not replied after the JD',
  STOPPED_RESPONDING_ON_QUESTIONS: 'stopped replying to the questions',
  CANDIDATE_SALARY_OUT_OF_RANGE: 'is out of the salary range',
  CANDIDATE_REFUSES_TO_RELOCATE: 'refuses to relocate',
};

export const classifyCandidateNews = (
  before: CandidateNewsSnapshot | undefined,
  after: CandidateNewsSnapshot | undefined,
): CandidateNews[] => {
  if (!after) {
    return [];
  }

  const who = `${after.name?.trim() || 'A candidate'} (candidateId: ${after.id})`;
  const news: CandidateNews[] = [];

  const beforeFlags = parseCandidateFlags(before?.candidateFlags) ?? {};
  const afterFlags = parseCandidateFlags(after.candidateFlags) ?? {};

  if (afterFlags.awaitingHuman && !beforeFlags.awaitingHuman) {
    news.push({
      kind: 'turn',
      line: `${who} asked something only the recruiter or client can answer: "${afterFlags.awaitingHuman.question}". They got a holding reply.`,
    });
  }

  if (
    afterFlags.bookedSlot &&
    afterFlags.bookedSlot.start !== beforeFlags.bookedSlot?.start
  ) {
    news.push({
      kind: 'turn',
      line: `${who} booked an interview for ${afterFlags.bookedSlot.start} (${afterFlags.bookedSlot.timeZone}).`,
    });
  }

  const status = after.status ?? null;

  if (status && status !== (before?.status ?? null)) {
    if (TURN_STATUSES[status]) {
      news.push({ kind: 'turn', line: `${who} ${TURN_STATUSES[status]}.` });
    } else if (NOTE_STATUSES[status]) {
      news.push({ kind: 'note', line: `${who} ${NOTE_STATUSES[status]}.` });
    }
  }

  const conversationStatus = after.candConversationStatus ?? null;

  if (
    conversationStatus &&
    conversationStatus !== (before?.candConversationStatus ?? null) &&
    NOTE_CONVERSATION_STATUSES[conversationStatus]
  ) {
    news.push({
      kind: 'note',
      line: `${who} ${NOTE_CONVERSATION_STATUSES[conversationStatus]}.`,
    });
  }

  return news;
};
