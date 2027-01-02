import { CANDIDATE_CHAT_START_CONTROL_FIELDS } from 'twenty-shared/arx';

import {
  type ReplyAttempt,
  type ReplyCheckTurn,
} from 'src/engine/core-modules/reply-check/types/reply-check.type';

type HistoryMessage = {
  role?: string | null;
  content?: unknown;
  tool_calls?: unknown[] | null;
};

const RECRUITER_INSTRUCTION_PREFIX = '[Arxena]';

// Stored as if the candidate had written them; they only start a turn
const CHAT_TRIGGERS: string[] = [
  ...CANDIDATE_CHAT_START_CONTROL_FIELDS,
  'remindCandidate',
  'resumeChat',
];

// Ends a message we tried to send and could not
export const SEND_FAILED_MARKER = '\n\n— Send failed: ';

// How the logs record a file that was sent or received
const ATTACHMENT_LOG_PATTERN =
  /^\[(?:JD shared|Text of the waiting file|document|image|audio|video|file)\b[^\]]*\]/;

export const toReplyCheckTurn = (
  direction: 'in' | 'out',
  body: string,
): ReplyCheckTurn => {
  const text = body.trim();
  const attachment = text.match(ATTACHMENT_LOG_PATTERN)?.[0];

  if (attachment) {
    return { from: 'attachment', text: attachment };
  }

  if (direction === 'out') {
    return { from: 'us', text };
  }

  return {
    from:
      text.startsWith(RECRUITER_INSTRUCTION_PREFIX) ||
      CHAT_TRIGGERS.includes(text)
        ? 'recruiter_instruction'
        : 'them',
    text,
  };
};

// Leaves out what the person never saw: the prompt, tool calls with the text
// around them, tool results, failed sends and turns that chose not to reply.
export const buildReplyCheckConversation = (
  history: HistoryMessage[],
): ReplyCheckTurn[] =>
  history.flatMap(({ role, content, tool_calls: toolCalls }) => {
    if (
      (role !== 'user' && role !== 'assistant') ||
      typeof content !== 'string' ||
      content.trim() === '' ||
      content.includes('#DONTRESPOND#') ||
      (role === 'assistant' && content.includes(SEND_FAILED_MARKER)) ||
      (toolCalls && toolCalls.length > 0)
    ) {
      // An instruction may mention the marker and still matters
      return role === 'user' &&
        typeof content === 'string' &&
        content.startsWith(RECRUITER_INSTRUCTION_PREFIX)
        ? [toReplyCheckTurn('in', content)]
        : [];
    }

    return [toReplyCheckTurn(role === 'user' ? 'in' : 'out', content)];
  });

// The end of the prompt for a lane whose later attempts run without tools: the
// facts the tools found, then the note, which has to come last.
export const buildRewriteRequest = (
  attempt: ReplyAttempt,
  toolResults: string[],
): string =>
  [
    ...(toolResults.length > 0
      ? [
          `[What your tools returned this turn. You have no tools now.]\n${toolResults.join('\n')}`,
        ]
      : []),
    ...(attempt.kind === 'revise' ? [`[Your draft]\n${attempt.draft}`] : []),
    attempt.note,
  ].join('\n\n');
