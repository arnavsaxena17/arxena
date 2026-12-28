import {
  CANDIDATE_CHAT_START_CONTROL_FIELDS,
  type CandidateWithFlags,
  type ChatControlsObjType,
  getCandidateChatControlValue,
} from 'twenty-shared';

// There is one chat, and startChat says it is on. Candidates started before
// that may still carry only a retired flag, which counts as the same.
export const determineActiveChatControl = (
  candidate: CandidateWithFlags | null | undefined,
): ChatControlsObjType | null =>
  CANDIDATE_CHAT_START_CONTROL_FIELDS.some((field) =>
    getCandidateChatControlValue(candidate, field),
  )
    ? { chatControlType: 'startChat' }
    : null;
