import { OUTREACH_SAMPLE_MESSAGE_COLUMN_KEY } from 'src/engine/core-modules/outreach-command/types/outreach-sample-message.types';

type AiColumnMeta = { status?: string; fitmentCriterion?: boolean };

// The answered AI columns of a row, as facts for the judge. Left out: its own
// earlier verdicts, which must not feed the next one, and drafted messages.
export const readAiColumnAnswers = (
  otherFields: Record<string, unknown> | undefined,
): Record<string, unknown> => {
  const meta = (otherFields?.aiColumns ?? {}) as Record<string, AiColumnMeta>;

  return Object.fromEntries(
    Object.entries(meta).flatMap(([key, column]) => {
      const value = otherFields?.[key];

      return column?.status !== 'ok' ||
        column.fitmentCriterion === true ||
        key.startsWith('fitment') ||
        key === OUTREACH_SAMPLE_MESSAGE_COLUMN_KEY ||
        value === undefined ||
        value === null ||
        value === ''
        ? []
        : [[key, value]];
    }),
  );
};
