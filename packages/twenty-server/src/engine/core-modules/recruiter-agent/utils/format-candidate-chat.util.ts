import {
  type ExpandableChatMessage,
  expandChatTranscriptRows,
} from 'src/engine/core-modules/arx-chat/utils/expand-chat-transcript-turns.util';

const formatTime = (value: string): string =>
  new Date(value).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

// The chat as the recruiter reads it on WhatsApp, oldest first. Null when
// nothing was ever said.
export const formatCandidateChat = ({
  candidateName,
  projectName,
  rows,
}: {
  candidateName: string;
  projectName: string | null;
  rows: ExpandableChatMessage[];
}): string | null => {
  const messages = expandChatTranscriptRows(rows).filter(({ message }) =>
    message?.trim(),
  );

  if (messages.length === 0) {
    return null;
  }

  return [
    `Chat with ${candidateName}${projectName ? ` (${projectName})` : ''}`,
    ...messages.map(
      ({ name, message, createdAt, whatsappDeliveryStatus }) =>
        `*${name === 'candidateMessage' ? candidateName : 'Us'}*, ${formatTime(createdAt)}${whatsappDeliveryStatus === 'failed' ? ' (not delivered)' : ''}\n${message.trim()}`,
    ),
  ].join('\n\n');
};
