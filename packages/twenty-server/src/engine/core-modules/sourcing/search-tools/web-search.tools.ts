import { Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { type ArxWebSearchService } from 'src/engine/core-modules/arx-web-search/arx-web-search.service';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { buildOutreachRow } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import { type NativeSearchTool } from 'src/engine/core-modules/sourcing/search-tools/native-search-tool.type';
import { SEARCH_RUN_FIELDS } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import {
  SourcingQueryRefusedError,
  type SourcingPage,
  type SourcingPageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';

const logger = new Logger('WebListSearch');

// One web-searched answer is a short list, not a population
const MAX_ROWS = 20;

const SYSTEM_PROMPT = `You build sourcing lists from web search. Search the web for the request and list only real entries you found on a web page.
Every entry must have the sourceUrl of the page that names it. Never invent an entry, a LinkedIn URL or a website; leave a field empty when the page does not give it.
Answer with JSON only, matching the schema.`;

type WebEntry = Record<string, unknown>;

const text = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const entrySchema = (entity: OutreachEntity): Record<string, unknown> => {
  const fields =
    entity === 'people'
      ? ['name', 'title', 'company', 'location', 'linkedinUrl', 'sourceUrl']
      : ['name', 'website', 'industry', 'location', 'linkedinUrl', 'sourceUrl'];

  return {
    type: 'object',
    properties: {
      entries: {
        type: 'array',
        items: {
          type: 'object',
          properties: Object.fromEntries(
            fields.map((field) => [field, { type: 'string' }]),
          ),
          required: ['name', 'sourceUrl'],
        },
      },
    },
    required: ['entries'],
  };
};

const parseRows = (
  entity: OutreachEntity,
  content: string | undefined,
): OutreachRow[] => {
  if (!isNonEmptyString(content)) {
    return [];
  }

  let entries: WebEntry[] = [];

  try {
    const parsed = JSON.parse(content) as { entries?: unknown };

    entries = Array.isArray(parsed.entries)
      ? parsed.entries.filter(
          (entry): entry is WebEntry =>
            typeof entry === 'object' && entry !== null,
        )
      : [];
  } catch (error) {
    logger.warn(
      `LLM web search returned invalid JSON: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  return (
    entries
      // An entry no page names is not evidence of anything
      .filter((entry) => isNonEmptyString(text(entry.sourceUrl)))
      .map((entry) =>
        buildOutreachRow(entity, 'web_llm', {
          id: text(entry.sourceUrl),
          name: text(entry.name),
          title: text(entry.title),
          companyName: text(entry.company),
          website: text(entry.website),
          industry: text(entry.industry),
          location: text(entry.location),
          linkedinUrl: text(entry.linkedinUrl),
          otherFields: { sourceUrl: text(entry.sourceUrl) },
        }),
      )
      .filter((row): row is OutreachRow => row !== null)
  );
};

// The web searched by an LLM (Perplexity Sonar). Rows carry the page that
// named them as evidence.
const fetchWebPage = async (
  service: ArxWebSearchService,
  request: SourcingPageRequest,
): Promise<SourcingPage> => {
  if (!service.isStructuredAvailable()) {
    throw new SourcingQueryRefusedError(
      'LLM web search is not configured (Perplexity). Use another source.',
    );
  }

  const ask = request.query.text ?? request.query.keywords;

  if (!isNonEmptyString(ask)) {
    throw new SourcingQueryRefusedError(
      'A request in plain words is required.',
    );
  }

  const limit = Math.min(request.limit, MAX_ROWS);
  const completion = await service.completeStructured({
    system: SYSTEM_PROMPT,
    user: `List up to ${limit} ${
      request.entity === 'people' ? 'people' : 'companies'
    }: ${ask.trim()}`,
    schema: entrySchema(request.entity),
  });
  const rows = parseRows(request.entity, completion?.content);
  const costUsd = completion?.costUsd ?? 0;

  return {
    normalized: {
      entity: request.entity,
      source: 'web_llm',
      rows: rows.slice(0, limit),
      signatureArgs: { query: ask },
      label: ask,
      spentUsd: costUsd,
    },
    providerTotal: null,
    costUsd,
  };
};

export const WebListInputZodSchema = z.strictObject({
  entity: z.enum(['people', 'company']).optional(),
  request: z
    .string()
    .optional()
    .describe(
      'The list wanted, in plain words, e.g. "speakers at Nasscom Product Conclave 2026"',
    ),
  ...SEARCH_RUN_FIELDS,
});

export const buildWebSearchTools = (
  service: ArxWebSearchService,
): NativeSearchTool[] => [
  {
    name: 'search_web_list',
    description:
      'Read the web section of the sourcing skill before your first call. Have an LLM search the web for a list no database holds (speakers, award winners, people in the news) and add it to the project tab. Up to 20 rows, each with the page that named it.',
    inputSchema: WebListInputZodSchema,
    reader: {
      sourceKey: 'web-llm',
      fetchPage: (request) => fetchWebPage(service, request),
    },
    buildQuery: (fields) => {
      const { entity, request } = fields as {
        entity?: OutreachEntity;
        request?: string;
      };

      return entity === undefined || request === undefined
        ? { refusal: 'entity and request are both required.' }
        : { entity, query: { text: request } };
    },
    isConfigured: () => service.isStructuredAvailable(),
  },
];
