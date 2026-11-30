import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';

import { ArxWebSearchService } from 'src/engine/core-modules/arx-web-search/arx-web-search.service';
import {
  type OutreachEntity,
  type OutreachRow,
} from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { buildOutreachRow } from 'src/engine/core-modules/outreach-command/rows/utils/outreach-rows-normalizers.util';
import {
  SourcingQueryRefusedError,
  type SourcingSource,
  type SourcingSourcePage,
  type SourcingSourcePageRequest,
} from 'src/engine/core-modules/sourcing/sources/sourcing-source.type';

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

// The web searched by an LLM (Perplexity Sonar): for lists no database
// covers, such as people named in news, conference speakers or award
// winners. Rows carry the page that named them as evidence.
@Injectable()
export class WebLlmSource implements SourcingSource {
  readonly key = 'web-llm';

  private readonly logger = new Logger(WebLlmSource.name);

  constructor(private readonly arxWebSearchService: ArxWebSearchService) {}

  async fetchPage(
    request: SourcingSourcePageRequest,
  ): Promise<SourcingSourcePage> {
    if (!this.arxWebSearchService.isStructuredAvailable()) {
      throw new SourcingQueryRefusedError(
        'LLM web search is not configured (Perplexity). Use another source.',
      );
    }

    const ask = request.query.text ?? request.query.keywords;

    if (!isNonEmptyString(ask)) {
      throw new SourcingQueryRefusedError(
        'An LLM web search needs a request in plain words in query.text, e.g. "speakers at Nasscom Product Conclave 2026".',
      );
    }

    const limit = Math.min(request.limit, MAX_ROWS);
    const completion = await this.arxWebSearchService.completeStructured({
      system: SYSTEM_PROMPT,
      user: `List up to ${limit} ${
        request.entity === 'people' ? 'people' : 'companies'
      }: ${ask.trim()}`,
      schema: entrySchema(request.entity),
    });
    const rows = this.parseRows(request.entity, completion?.content);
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
  }

  private parseRows(
    entity: OutreachEntity,
    content: string | undefined,
  ): OutreachRow[] {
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
      this.logger.warn(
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
  }
}
