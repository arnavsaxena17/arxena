import {
  type OutreachEntity,
  type OutreachSource,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import {
  buildEmptyTabShape,
  normalizeToolOutputToTabRows,
  type NormalizedToolOutput,
} from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';

// A provider response through the existing normaliser for its shape. A page
// with no rows is an empty result, never an error: the query is still
// recorded for coverage.
export const normalizeSourcePage = ({
  normalizerKey,
  args,
  raw,
  entity,
  source,
}: {
  // The TAB_ROW_NORMALIZERS key whose shape this response has
  normalizerKey: string;
  args: Record<string, unknown>;
  raw: unknown;
  entity: OutreachEntity;
  source: OutreachSource;
}): NormalizedToolOutput =>
  normalizeToolOutputToTabRows(normalizerKey, args, raw) ??
  buildEmptyTabShape(normalizerKey, args, raw) ?? {
    entity,
    source,
    rows: [],
    signatureArgs: args,
    label: '',
  };
