import type { AskQuestionItem, AskQuestionResponse } from 'twenty-shared/ai';

import { type ProjectSummary } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';

export type WhatsappInboundMessage = {
  id?: string;
  from?: string;
  type?: string;
  // Set when the recruiter swipe-replies to one of our messages
  context?: { id?: string; from?: string };
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
};

export const buildProjectReply = ({
  formatted,
  project,
  projectUrl,
}: {
  formatted: string;
  project: ProjectSummary | null;
  projectUrl: string | null;
}): string => {
  if (!project) {
    return formatted;
  }

  const labelled = `[${project.label}] ${formatted}`;

  return projectUrl
    ? `${labelled}\n\nOpen in Arxena → ${projectUrl}`
    : labelled;
};

export const isNonEmpty = (value?: string | null): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const extractText = (message: WhatsappInboundMessage): string | null => {
  if (isNonEmpty(message.text?.body)) {
    return message.text.body;
  }

  if (isNonEmpty(message.button?.text)) {
    return message.button.text;
  }

  const interactiveReply =
    message.interactive?.button_reply ?? message.interactive?.list_reply;

  if (isNonEmpty(interactiveReply?.title)) {
    return interactiveReply.title;
  }

  return null;
};

export const buildAnswer = (
  text: string,
  questions: AskQuestionItem[],
): AskQuestionResponse | null => {
  const question = questions[0];

  if (!question) {
    return null;
  }

  const tokens = text
    .split(/[,;\n]+|\band\b/gi)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const numeric = /^\d+$/.test(text.trim())
    ? Number.parseInt(text.trim(), 10)
    : null;

  if (numeric !== null && numeric >= 1 && numeric <= question.options.length) {
    return { selectedOptionIndices: [numeric - 1] };
  }

  const matchingIndices = tokens
    .map((token) =>
      question.options.findIndex(
        (option) =>
          option.label.toLowerCase() === token.toLowerCase() ||
          option.label.toLowerCase().startsWith(token.toLowerCase()),
      ),
    )
    .filter((index) => index >= 0);

  if (matchingIndices.length > 0) {
    return question.allowMultiSelect === true
      ? { selectedOptionIndices: [...new Set(matchingIndices)] }
      : { selectedOptionIndices: [matchingIndices[0]] };
  }

  // The user can always type an answer, so free text is the fallback rather
  // than a failure
  return text.trim().length > 0
    ? { selectedOptionIndices: [], freeText: text.trim() }
    : null;
};

export const renderPendingQuestionPrompt = (
  questions: AskQuestionItem[],
): string => {
  const lines = ['I need a quick answer before I can run this:', ''];

  questions.forEach((question) => {
    lines.push(question.question);
    question.options.forEach((option, optionIndex) => {
      lines.push(
        `   ${optionIndex + 1}) ${option.label}${option.isRecommended ? ' (recommended)' : ''}`,
      );
    });
    lines.push('');
  });

  lines.push(`Reply with the number of your choice, or type your own answer.`);

  return lines.join('\n');
};

// WhatsApp renders *bold*, _italic_ and plain lines. Markdown tables and headings are noise there.
export const formatForWhatsapp = (markdown: string): string => {
  const lines = markdown.split('\n');
  const output: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();

    if (/^\s*\|?[\s:-]*\|[\s:|-]*\|?\s*$/.test(line) && line.includes('|')) {
      continue;
    }

    if (/^\s*#{1,6}\s+/.test(line)) {
      output.push(`*${line.replace(/^\s*#{1,6}\s+/, '').trim()}*`);
      continue;
    }

    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      const cells = line
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0);

      if (cells.length > 1) {
        output.push(`${cells[0]}: ${cells.slice(1).join(' · ')}`);
        continue;
      }
    }

    output.push(
      line
        .replace(/\*\*(.+?)\*\*/g, '*$1*')
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1 ($2)')
        .replace(/`([^`]+)`/g, '$1'),
    );
  }

  return output
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};
