import type {
  AskQuestionItem,
  AskQuestionResponse,
  ProposedToolCall,
  ToolCallApprovalResponse,
} from 'twenty-shared/ai';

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

// WhatsApp has no approval card, so a proposed call is answered in words. Only
// a leading yes/no counts as a decision; anything else is a new instruction and
// the proposal is skipped rather than guessed at.
const APPROVE_PATTERN =
  /^(?:1|y|yes|yeah|yep|ok|okay|sure|approve|approved|go ahead|do it|send it|confirm)\b/i;
const REJECT_PATTERN =
  /^(?:2|n|no|nope|reject|rejected|cancel|stop|don'?t|do not)\b/i;

export const buildProposalDecision = (
  text: string,
): ToolCallApprovalResponse | null => {
  const trimmed = text.trim();

  const readFeedback = (pattern: RegExp): string | undefined => {
    const rest = trimmed
      .replace(pattern, '')
      .replace(/^[\s,.:;-]+/, '')
      .trim();

    return rest.length > 0 ? rest : undefined;
  };

  if (APPROVE_PATTERN.test(trimmed)) {
    const feedback = readFeedback(APPROVE_PATTERN);

    return feedback
      ? { decision: 'approve', feedback }
      : { decision: 'approve' };
  }

  if (REJECT_PATTERN.test(trimmed)) {
    const feedback = readFeedback(REJECT_PATTERN);

    return feedback ? { decision: 'reject', feedback } : { decision: 'reject' };
  }

  return null;
};

export const renderPendingProposalPrompt = (
  proposal: ProposedToolCall,
): string =>
  [
    'I need a quick answer before I can run this:',
    '',
    proposal.summary,
    '',
    '1) Approve',
    '2) Reject',
    '',
    'Reply 1 to approve, 2 to reject, or type what you want changed.',
  ].join('\n');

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

// Record references are an in-app affordance: the chat UI turns them into
// clickable chips. WhatsApp has no renderer for them, so the raw markup would
// reach the recruiter verbatim. The name is already in the prose, so drop it.
// The leading whitespace goes with it, so a reference on its own line leaves
// no blank gap and one mid-sentence does not leave a double space.
const RECORD_REFERENCE_PATTERNS: RegExp[] = [
  // Canonical form the prompt asks for, closed with [[/record]]
  /[ \t]*\[\[(?:record:)?[a-zA-Z]+:[0-9a-fA-F-]{36}:[^\n]*?\[\[\/record\]\]/g,
  // Short form the chat UI also accepts, closed with ]]
  /[ \t]*\[\[(?:record:)?[a-zA-Z]+:[0-9a-fA-F-]{36}:[^\n]*?\]\]/g,
  // Truncated: no close tag at all, so drop the rest of the line
  /[ \t]*\[\[(?:record:)?[a-zA-Z]+:[^\n]*$/gm,
  // Any leftover tag fragment
  /\[\[\/?record[^\]]*\]\]?/g,
];

export const stripRecordReferences = (text: string): string =>
  RECORD_REFERENCE_PATTERNS.reduce(
    (result, pattern) => result.replace(pattern, ''),
    text,
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim();

// WhatsApp renders *bold*, _italic_ and plain lines. Markdown tables and headings are noise there.
export const formatForWhatsapp = (markdown: string): string => {
  const lines = stripRecordReferences(markdown).split('\n');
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
