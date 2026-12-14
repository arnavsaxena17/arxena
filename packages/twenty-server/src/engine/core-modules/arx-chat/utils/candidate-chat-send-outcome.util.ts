// A candidate chat turn can end without a message going out: the model may
// answer #DONTRESPOND#, the send may be suppressed, or the provider may fail.
// The lane turn has to report that, so the agent never tells the recruiter a
// message went out when it did not.
export type CandidateChatSendOutcome = {
  sent: boolean;
  reason?: string;
};

const DO_NOT_RESPOND_MARKERS = [
  '#DONTRESPOND#',
  'DONTRESPOND',
  'DONOTRESPOND',
] as const;

export const isDoNotRespondReply = (content?: string | null): boolean =>
  typeof content === 'string' &&
  DO_NOT_RESPOND_MARKERS.some((marker) => content.includes(marker));

export const DO_NOT_RESPOND_REASON =
  'The candidate chat chose not to reply (#DONTRESPOND#), so no message went out.';
