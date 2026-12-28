import {
  extractImageFilesFromToolOutput,
  isNonEmpty,
  type WhatsappReplyFile,
} from 'src/engine/core-modules/whatsapp-agent/utils/whatsapp-agent-reply.util';

export type ClientReplyPart = {
  id: string;
  type: string;
  textContent: string | null;
  toolOutput: unknown;
};

export type ClientReply = {
  messageId: string;
  text: string;
  files: WhatsappReplyFile[];
  // The saved parts `text` came from, in order
  textPartIds: string[];
  toolResults: string[];
};

const isToolPart = ({ type }: ClientReplyPart) => type.startsWith('tool-');

// The reply is what the model wrote after its last tool call. Text before that
// is it talking to itself between steps; it is the reply only when nothing
// follows, as when it writes and then asks a question.
export const readClientReply = (
  messageId: string,
  parts: ClientReplyPart[],
): ClientReply => {
  const replyParts: ClientReplyPart[] = [];

  for (const part of [...parts].reverse()) {
    if (isToolPart(part) && replyParts.length > 0) {
      break;
    }

    if (part.type === 'text' && isNonEmpty(part.textContent)) {
      replyParts.unshift(part);
    }
  }

  const toolParts = parts.filter(isToolPart);

  return {
    messageId,
    text: replyParts
      .map(({ textContent }) => textContent)
      .join('\n\n')
      .trim(),
    files: toolParts.flatMap(({ toolOutput }) =>
      extractImageFilesFromToolOutput(toolOutput),
    ),
    textPartIds: replyParts.map(({ id }) => id),
    toolResults: toolParts
      .filter(({ toolOutput }) => toolOutput !== null)
      .map(
        ({ type, toolOutput }) =>
          `${type.slice('tool-'.length)}: ${JSON.stringify(toolOutput)}`,
      ),
  };
};
