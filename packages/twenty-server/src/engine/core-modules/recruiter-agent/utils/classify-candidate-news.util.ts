import {
  getCandidateConversationStatusDefinition,
  parseCandidateFlags,
} from 'twenty-shared/arx';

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

// The pipeline status is mostly the recruiter's own; only what the candidate
// bot sets is worth a note
const PIPELINE_NOTE_STATUSES: Record<string, string> = {
  INTERESTED: 'marked interested',
  NOT_INTERESTED: 'marked not interested',
  CV_RECEIVED: 'sent their CV',
};

// D4: what the agent hears is decided by each conversation status's
// attention level in twenty-shared/arx/candidateConversationStatus.ts
export const classifyCandidateNews = (
  before: CandidateNewsSnapshot | undefined,
  after: CandidateNewsSnapshot | undefined,
): CandidateNews[] => {
  if (!after) {
    return [];
  }

  const who = `${after.name?.trim() || 'A candidate'} (candidateId: ${after.id})`;
  const news: CandidateNews[] = [];

  const conversationStatus = after.candConversationStatus ?? null;
  const definition =
    getCandidateConversationStatusDefinition(conversationStatus);

  if (
    definition &&
    conversationStatus !== (before?.candConversationStatus ?? null) &&
    definition.attention !== 'none'
  ) {
    news.push({
      kind: definition.attention,
      line: `${who} is now "${definition.label}" (${definition.value})${describeDetail(definition.value, after)}.`,
    });
  }

  const status = after.status ?? null;

  if (
    status &&
    status !== (before?.status ?? null) &&
    PIPELINE_NOTE_STATUSES[status]
  ) {
    news.push({
      kind: 'note',
      line: `${who} ${PIPELINE_NOTE_STATUSES[status]}.`,
    });
  }

  return news;
};

// The facts behind a status that the agent needs to act on it
const describeDetail = (
  conversationStatus: string,
  candidate: CandidateNewsSnapshot,
): string => {
  const flags = parseCandidateFlags(candidate.candidateFlags);

  if (
    conversationStatus === 'CANDIDATE_HAS_QUESTION_FOR_RECRUITER' &&
    flags?.awaitingHuman
  ) {
    return `: they asked "${flags.awaitingHuman.question}" and got a holding reply`;
  }

  if (conversationStatus === 'INTERVIEW_SCHEDULED' && flags?.bookedSlot) {
    return `: ${flags.bookedSlot.start} (${flags.bookedSlot.timeZone})`;
  }

  return '';
};
