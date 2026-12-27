import { isNonEmptyString } from '@sniptt/guards';
import type { AskQuestionItem, AskQuestionResponse } from 'twenty-shared/ai';

import { type ProjectSummary } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-router.service';

// A media message carries a Meta media id, not the bytes. The id is exchanged
// for a short-lived download URL when the turn runs.
export type WhatsappMediaPart = {
  id?: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
  sha256?: string;
  // Audio only: a recorded voice note rather than an uploaded file
  voice?: boolean;
};

export type WhatsappInboundMessage = {
  id?: string;
  from?: string;
  type?: string;
  // Set when the recruiter swipe-replies to one of our messages
  context?: { id?: string; from?: string; projectId?: string };
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    list_reply?: { id?: string; title?: string };
  };
  document?: WhatsappMediaPart;
  image?: WhatsappMediaPart;
  audio?: WhatsappMediaPart;
  video?: WhatsappMediaPart;
};

export type WhatsappInboundMedia = {
  kind: 'document' | 'image' | 'audio' | 'video';
  mediaId: string;
  mimeType: string;
  filename: string;
  caption: string | null;
  isVoiceNote: boolean;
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

// A screenshot the computer tool took during the turn. The bytes live in the
// AgentChat folder, so the fileId is enough to send it back on WhatsApp.
export type WhatsappReplyFile = {
  fileId: string;
  filename: string;
  mimeType: string;
};

// Tool results carry their media as `result.files` (the computer tool's
// screenshots). Only images are forwarded; documents stay in the app.
export const extractImageFilesFromToolOutput = (
  toolOutput: unknown,
): WhatsappReplyFile[] => {
  const result = (toolOutput as { result?: { files?: unknown } } | null)
    ?.result;
  const files = Array.isArray(result?.files) ? result.files : [];
  const images: WhatsappReplyFile[] = [];
  const seenFileIds = new Set<string>();

  for (const file of files) {
    if (typeof file !== 'object' || file === null) {
      continue;
    }

    const { fileId, filename, mimeType } = file as Record<string, unknown>;

    if (typeof fileId !== 'string' || typeof mimeType !== 'string') {
      continue;
    }

    if (!mimeType.startsWith('image/')) {
      continue;
    }

    if (seenFileIds.has(fileId)) {
      continue;
    }

    seenFileIds.add(fileId);

    images.push({
      fileId,
      filename:
        typeof filename === 'string' && filename.length > 0
          ? filename
          : `screenshot-${fileId}.png`,
      mimeType,
    });
  }

  return images;
};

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

const MEDIA_KINDS = ['document', 'image', 'audio', 'video'] as const;

const extensionForMimeType = (mimeType: string): string => {
  const subtype = mimeType.split('/')[1]?.split(';')[0]?.trim();

  if (!isNonEmpty(subtype)) {
    return 'bin';
  }

  // WhatsApp voice notes report audio/ogg; codecs=opus
  return subtype === 'ogg' ? 'ogg' : subtype.replace(/[^a-z0-9]/gi, '');
};

// A media message has no text body, so the caption is the only thing the
// recruiter typed. The filename is what the model and the attachment row show.
export const extractMedia = (
  message: WhatsappInboundMessage,
): WhatsappInboundMedia | null => {
  for (const kind of MEDIA_KINDS) {
    const part = message[kind];

    if (!isNonEmpty(part?.id)) {
      continue;
    }

    const mimeType = isNonEmpty(part.mime_type)
      ? part.mime_type
      : 'application/octet-stream';
    const extension = extensionForMimeType(mimeType);
    const fallbackName =
      kind === 'audio' && part.voice === true
        ? `voice-note-${part.id}.${extension}`
        : `${kind}-${part.id}.${extension}`;

    return {
      kind,
      mediaId: part.id,
      mimeType,
      filename: isNonEmpty(part.filename) ? part.filename : fallbackName,
      caption: isNonEmpty(part.caption) ? part.caption : null,
      isVoiceNote: kind === 'audio' && part.voice === true,
    };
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

  // "Not yet, but message Farah" picks an option and asks for more: only an
  // answer that is nothing but options may drop the words
  if (
    matchingIndices.length > 0 &&
    matchingIndices.length === tokens.length &&
    (question.allowMultiSelect === true || tokens.length === 1)
  ) {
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

// The agent's own question and options. The numbers are what buildAnswer reads
// back, so nothing else is added to the agent's words.
export const renderPendingQuestionPrompt = (
  questions: AskQuestionItem[],
): string => {
  const lines: string[] = [];

  questions.forEach((question) => {
    lines.push(question.question);
    question.options.forEach((option, optionIndex) => {
      lines.push(
        `   ${optionIndex + 1}) ${option.label}${option.isRecommended ? ' (recommended)' : ''}`,
      );

      if (isNonEmptyString(option.description)) {
        lines.push(`      ${option.description.trim()}`);
      }
    });
    lines.push('');
  });

  return lines.join('\n').trim();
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
