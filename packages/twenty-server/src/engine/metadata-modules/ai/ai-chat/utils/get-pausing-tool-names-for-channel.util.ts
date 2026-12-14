import {
  ASK_QUESTION_TOOL_NAME,
  PROPOSE_TOOL_CALL_TOOL_NAME,
  REQUEST_FORM_TOOL_NAME,
} from 'twenty-shared/ai';

import { type BrowsingContextType } from 'src/engine/metadata-modules/ai/ai-agent/types/browsingContext.type';

// A pausing tool parks the thread until the person answers it, so it may only
// be exposed where the channel can carry that answer back. WhatsApp has a reply
// path for ask_question only: there is no approval card for a proposal and no
// form to fill in, so either one would park the thread on something the
// recruiter cannot answer and every later message would queue behind it.
const WHATSAPP_PAUSING_TOOL_NAMES: readonly string[] = [ASK_QUESTION_TOOL_NAME];

const DEFAULT_PAUSING_TOOL_NAMES: readonly string[] = [
  ASK_QUESTION_TOOL_NAME,
  REQUEST_FORM_TOOL_NAME,
  PROPOSE_TOOL_CALL_TOOL_NAME,
];

export const getPausingToolNamesForChannel = (
  browsingContextType: BrowsingContextType['type'] | null | undefined,
): readonly string[] =>
  browsingContextType === 'whatsapp'
    ? WHATSAPP_PAUSING_TOOL_NAMES
    : DEFAULT_PAUSING_TOOL_NAMES;
