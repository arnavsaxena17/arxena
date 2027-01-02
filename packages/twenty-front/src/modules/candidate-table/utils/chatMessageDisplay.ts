import { type MessageNode } from 'twenty-shared/arx';

import { isAgentInstructionMessage } from '@/candidate-table/utils/formatMessagesExchanged';

const FILE_LINE_PATTERN = /\n?\[(?:Attachment|JD shared): (.+)\]$/;
const TEMPLATE_ONLY_PATTERN = /^\[Template: (\w+)\]$/;
// The caption every file went out with before its name was saved
const UNNAMED_FILE_CAPTION = 'Sharing the JD';

export const splitMessageFile = (
  message: string,
): { text: string; file: { name: string | null } | null } => {
  const fileLine = FILE_LINE_PATTERN.exec(message);

  if (fileLine !== null) {
    return {
      text: message.slice(0, fileLine.index),
      file: { name: fileLine[1] },
    };
  }

  return {
    text: message,
    file: message === UNNAMED_FILE_CAPTION ? { name: null } : null,
  };
};

// Set only for older sends, which saved the template's name and not its text
export const getUnsavedTemplateName = (message: string): string | null =>
  TEMPLATE_ONLY_PATTERN.exec(message)?.[1] ?? null;

export type DeliveryState = 'sent' | 'delivered' | 'read' | 'failed';

export const getDeliveryState = (
  status: string | null | undefined,
): DeliveryState =>
  status === 'delivered' || status === 'read' || status === 'failed'
    ? status
    : 'sent';

export const getDeliveryLabel = (
  message: Pick<
    MessageNode,
    'whatsappDeliveryStatus' | 'deliveryFailureReason'
  >,
): string => {
  switch (getDeliveryState(message.whatsappDeliveryStatus)) {
    case 'read':
      return 'Read';
    case 'delivered':
      return 'Delivered, not read yet';
    case 'failed':
      return message.deliveryFailureReason === 'reengagement_window_closed'
        ? 'Not delivered: WhatsApp only allows an approved template until they reply'
        : 'Not delivered';
    case 'sent':
      return 'Sent, no delivery receipt yet';
  }
};

// A later message in either direction means the rejected one no longer matters:
// a template went out instead, or the candidate wrote and opened the window
export const isBlockedByClosedWindow = (messages: MessageNode[]): boolean => {
  const latest = messages
    .filter(
      ({ message }) =>
        !isAgentInstructionMessage(message) &&
        !message?.includes('DONTRESPOND'),
    )
    .reduce<MessageNode | null>(
      (newest, message) =>
        newest === null ||
        new Date(message.createdAt) >= new Date(newest.createdAt)
          ? message
          : newest,
      null,
    );

  return (
    latest?.whatsappDeliveryStatus === 'failed' &&
    latest.deliveryFailureReason === 'reengagement_window_closed'
  );
};
