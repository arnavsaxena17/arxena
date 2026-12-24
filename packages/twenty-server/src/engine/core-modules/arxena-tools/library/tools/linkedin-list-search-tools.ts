import { type LinkedInSearchType } from 'twenty-shared';

import { toToolJsonSchema } from 'src/engine/core-modules/record-crud/utils/to-tool-json-schema.util';

import { callRestAPI } from '../api/rest-client';
import {
  LIBRARY_SEARCH_TOOL_SCHEMAS,
  type LibrarySearchToolName,
} from '../schemas';
import { type McpTool } from '../types/tool-types';

type LinkedinListSearch = {
  name: LibrarySearchToolName;
  category: 'people' | 'companies';
  searchType: LinkedInSearchType;
  description: string;
};

const READ_FIRST =
  'Read the linkedin section of the sourcing skill before your first call.';
const WRITES =
  "Uses the member's own seat, free, 1,000 results per search. Places, industries, companies and schools are written as names.";

const LINKEDIN_LIST_SEARCHES: LinkedinListSearch[] = [
  {
    name: 'search_linkedin_classic_people',
    category: 'people',
    searchType: 'classic',
    description: `${READ_FIRST} Search people with a normal LinkedIn account (Premium included): keywords, title, company, place, school. ${WRITES} Writes the People tab and returns counts, never rows.`,
  },
  {
    name: 'search_linkedin_sales_navigator_people',
    category: 'people',
    searchType: 'sales_navigator',
    description: `${READ_FIRST} Search people with a Sales Navigator seat: title, seniority, function, company size, lead and account lists, each with exclusions. ${WRITES} Writes the People tab and returns counts, never rows.`,
  },
  {
    name: 'search_linkedin_recruiter_people',
    category: 'people',
    searchType: 'recruiter',
    description: `${READ_FIRST} Search candidates with a LinkedIn Recruiter seat: titles, skills and employers with priority and scope, open to work, relocation. ${WRITES} Writes the People tab and returns counts, never rows.`,
  },
  {
    name: 'search_linkedin_classic_companies',
    category: 'companies',
    searchType: 'classic',
    description: `${READ_FIRST} Search companies with a normal LinkedIn account: keywords, industry, place, size. ${WRITES} Writes the Companies tab and returns counts, never rows.`,
  },
  {
    name: 'search_linkedin_sales_navigator_companies',
    category: 'companies',
    searchType: 'sales_navigator',
    description: `${READ_FIRST} Search companies with a Sales Navigator seat: industry, headquarters, size and growth, revenue, department size, account lists. ${WRITES} Writes the Companies tab and returns counts, never rows.`,
  },
];

// Reads one page. ArxenaToolProvider checks the input, pages the search and
// sends the rows to the project tab.
export const linkedinListSearchTools: McpTool[] = LINKEDIN_LIST_SEARCHES.map(
  ({ name, category, searchType, description }) => ({
    definition: {
      name,
      description,
      inputSchema: toToolJsonSchema(
        LIBRARY_SEARCH_TOOL_SCHEMAS[name],
      ) as McpTool['definition']['inputSchema'],
    },
    handler: async (args, config) => {
      const { cursor, url, limit, account_id, ...searchParameters } = args as {
        account_id?: string;
        cursor?: string;
        url?: string;
        limit?: number;
      } & Record<string, unknown>;
      const [endpoint, body] =
        cursor !== undefined
          ? ['search/continue', { cursor }]
          : url !== undefined
            ? ['search/url', { url }]
            : [`search/auto/${category}`, { searchType, searchParameters }];

      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'linkedin-search',
        endpoint as string,
        body as Record<string, unknown>,
        {
          ...(limit !== undefined && { limit: String(limit) }),
          ...(account_id !== undefined && { account_id }),
        },
      );
    },
  }),
);
