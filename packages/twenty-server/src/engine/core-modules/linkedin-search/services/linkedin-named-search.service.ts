import { Injectable } from '@nestjs/common';

import { type LinkedInSearchType } from 'twenty-shared';

import { LinkedinParameterResolver } from 'src/engine/core-modules/candidate-search/utils/linkedin-parameter-resolver.util';
import { LinkedInSearchService } from 'src/engine/core-modules/linkedin-search/services/linkedin-search.service';
import { type LinkedInSearchResponse } from 'src/engine/core-modules/linkedin-search/types/linkedin-search-response.type';
import { type LinkedinSearchCategory } from 'src/engine/core-modules/linkedin-search/utils/linkedin-search-mode.util';

// A search with a name LinkedIn does not know; nothing was searched
export class LinkedinUnknownNameError extends Error {}

// Request field -> the kind of name it holds
const NAMED_FIELDS: Readonly<Record<string, string>> = {
  location: 'location',
  company_location: 'location',
  industry: 'industry',
  company: 'company',
  past_company: 'company',
  school: 'school',
};

const LINKEDIN_ID = /^\d+$|urn:li:/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// Auto search (classic, Sales Navigator or Recruiter) whose places,
// industries, companies and schools are written as names. A name with no match
// is refused: dropping it would silently widen the search.
@Injectable()
export class LinkedinNamedSearchService {
  constructor(
    private readonly linkedInSearchService: LinkedInSearchService,
    private readonly linkedinParameterResolver: LinkedinParameterResolver,
  ) {}

  async search({
    accountId,
    mode,
    category,
    searchParameters,
    cursor,
    limit,
  }: {
    accountId: string;
    mode: LinkedInSearchType;
    category: LinkedinSearchCategory;
    searchParameters: Record<string, unknown> | undefined;
    cursor?: string;
    limit?: number;
  }): Promise<
    LinkedInSearchResponse & {
      searchType: LinkedInSearchType;
      resolvedNames: string[];
    }
  > {
    const { resolved, resolvedNames } = await this.resolveNames(
      searchParameters ?? {},
      accountId,
    );
    const request = {
      accountId,
      mode,
      searchParameters: resolved,
      cursor,
      limit,
    };
    const result =
      category === 'companies'
        ? await this.linkedInSearchService.searchCompaniesAuto(request)
        : await this.linkedInSearchService.searchPeopleAuto(request);

    return { ...result, resolvedNames };
  }

  private async resolveNames(
    searchParameters: Record<string, unknown>,
    accountId: string,
  ): Promise<{ resolved: Record<string, unknown>; resolvedNames: string[] }> {
    const unknown: string[] = [];
    const resolvedNames: string[] = [];

    const toId = async (name: string, field: string): Promise<string> => {
      if (LINKEDIN_ID.test(name)) {
        return name;
      }

      const match = await this.findName(name, NAMED_FIELDS[field], accountId);

      if (match === undefined) {
        unknown.push(`${field} "${name}"`);

        return name;
      }

      resolvedNames.push(`${field} "${name}" -> ${match.title}`);

      return match.id;
    };

    const toIds = async (entries: unknown, field: string): Promise<unknown> => {
      if (!Array.isArray(entries)) {
        return entries;
      }

      const ids: unknown[] = [];

      // One at a time: LinkedIn lookups are spaced per account anyway
      for (const entry of entries) {
        if (typeof entry === 'string') {
          ids.push(await toId(entry, field));
        } else if (isRecord(entry) && typeof entry.id === 'string') {
          ids.push({ ...entry, id: await toId(entry.id, field) });
        } else {
          // Recruiter companies are keywords, not ids
          ids.push(entry);
        }
      }

      return ids;
    };

    const resolved = { ...searchParameters };

    for (const field of Object.keys(NAMED_FIELDS)) {
      const value = searchParameters[field];

      if (Array.isArray(value)) {
        resolved[field] = await toIds(value, field);
      } else if (isRecord(value)) {
        resolved[field] = {
          ...value,
          ...(value.include !== undefined && {
            include: await toIds(value.include, field),
          }),
          ...(value.exclude !== undefined && {
            exclude: await toIds(value.exclude, field),
          }),
        };
      }
    }

    if (unknown.length > 0) {
      throw new LinkedinUnknownNameError(
        `LinkedIn has no match for ${unknown.join(', ')}. Write it as LinkedIn does (search_linkedin_parameters lists the options), or leave it out.`,
      );
    }

    return { resolved, resolvedNames };
  }

  // Asked one name at a time: given a list, the resolver drops the names it
  // cannot match without saying which
  private async findName(
    name: string,
    kind: string,
    accountId: string,
  ): Promise<{ id: string; title: string } | undefined> {
    const resolved = (await this.linkedinParameterResolver.resolveParameterIds(
      { [kind]: [name] },
      accountId,
      'named-search',
    )) as Record<string, unknown>;
    const ids = resolved[kind];
    const display = resolved[`${kind}_display`];
    const id = Array.isArray(ids) ? ids[0] : undefined;

    if (typeof id !== 'string') {
      return undefined;
    }

    const title =
      Array.isArray(display) && isRecord(display[0])
        ? display[0].title
        : undefined;

    return { id, title: typeof title === 'string' ? title : name };
  }
}
