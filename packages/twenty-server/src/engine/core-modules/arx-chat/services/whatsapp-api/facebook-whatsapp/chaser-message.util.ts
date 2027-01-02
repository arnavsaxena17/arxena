import { getGreetingName } from 'twenty-shared/arx';

import {
  CHASER_TEMPLATES,
  type ChaserAudience,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-template.const';

// A template message holds 1024 characters with its fixed lines
const MAX_MESSAGE_LENGTH = 600;
const MAX_NAME_LENGTH = 100;

const GREETING_PATTERN =
  /^(?:hi|hello|hey|dear)\b(?:\s+[\p{L}.'-]+){0,3}\s*[,!.:-]\s*/iu;

// Told to whoever writes the message, so it reads as one with the fixed lines
export const CHASER_WRITING_RULES = `The person last wrote more than 24 hours ago, so WhatsApp only delivers your message inside a fixed template. The template already greets them by name, says it is about their request, and asks them to reply. Write only the middle: one or two plain sentences, under 400 characters, with no greeting, sign-off, line breaks, lists or files. Say exactly what is pending from them. WhatsApp allows this only for updates on something already under way: never promote, offer or persuade.`;

// Meta rejects line breaks and empty values inside a template parameter
export const toTemplateParam = (
  value: string,
  maxLength: number,
  fallback: string,
): string => {
  const text = value.replace(/\s+/g, ' ').trim();

  if (text.length === 0) {
    return fallback;
  }

  if (text.length <= maxLength) {
    return text;
  }

  const cut = text.slice(0, maxLength - 1);
  const sentenceEnd = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('? '),
    cut.lastIndexOf('! '),
  );

  return sentenceEnd > maxLength / 2
    ? cut.slice(0, sentenceEnd + 1)
    : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
};

export type ChaserMessage = {
  templateName: string;
  parameters: string[];
  // What the person reads, for the transcript
  text: string;
};

export const buildChaserMessage = ({
  audience,
  firstName,
  role,
  message,
}: {
  audience: ChaserAudience;
  // Their full name when known, so initials can be greeted properly
  firstName?: string | null;
  role?: string | null;
  message: string;
}): ChaserMessage => {
  const { name, body } = CHASER_TEMPLATES[audience];
  const parameters = [
    toTemplateParam(getGreetingName(firstName), MAX_NAME_LENGTH, 'there'),
    toTemplateParam(role ?? '', MAX_NAME_LENGTH, 'the role we discussed'),
    toTemplateParam(
      message.trim().replace(GREETING_PATTERN, ''),
      MAX_MESSAGE_LENGTH,
      'We are waiting to hear back from you.',
    ),
  ];

  return {
    templateName: name,
    parameters,
    text: body.replace(
      /\{\{(\d)\}\}/g,
      (_, position: string) => parameters[Number(position) - 1],
    ),
  };
};
