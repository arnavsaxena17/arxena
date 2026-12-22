type TurnPart = {
  type: string;
  state?: string;
  input?: unknown;
  output?: unknown;
};

const MAX_CALLS_NAMED = 25;
const MAX_INPUT_LENGTH = 160;
const MAX_WAITING_LENGTH = 1500;

const describeCall = (part: TurnPart): string => {
  const input = (JSON.stringify(part.input ?? {}) ?? '').slice(
    0,
    MAX_INPUT_LENGTH,
  );

  return `- ${part.type.slice('tool-'.length)} ${input}`;
};

// The model starts the turn over after a restart. Without this it repeats what
// already happened, such as a message sent or a record created, or does work a
// newer message has already called off.
export const describeInterruptedTurn = (
  parts: TurnPart[],
  waitingMessages: string[] = [],
): string => {
  const calls = parts.filter((part) => part.type.startsWith('tool-'));
  const finished = calls.filter((part) => part.state?.startsWith('output'));
  const unfinished = calls.filter((part) => !part.state?.startsWith('output'));

  return [
    '[System note, not written by the user] The server restarted while you were answering the message above, so you are answering it again. Read the current state first, then continue from where the work stopped. Do not send, create or pay for anything a second time.',
    finished.length > 0
      ? `Already finished:\n${finished.slice(-MAX_CALLS_NAMED).map(describeCall).join('\n')}`
      : '',
    unfinished.length > 0
      ? `Cut off while running, so it may be partly done:\n${unfinished.slice(-MAX_CALLS_NAMED).map(describeCall).join('\n')}`
      : '',
    waitingMessages.length > 0
      ? `The user has since sent these, and each gets its own turn right after this one:\n${waitingMessages.map((message) => `- ${message.slice(0, MAX_WAITING_LENGTH)}`).join('\n')}\nWhere one of them changes, replaces or stops what the message above asks, do not do that work now. If nothing is left to do, end this turn with one line saying the newer message is next.`
      : '',
  ]
    .filter((line) => line !== '')
    .join('\n\n');
};
