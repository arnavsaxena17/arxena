import { toToolJsonSchema } from 'src/engine/core-modules/record-crud/utils/to-tool-json-schema.util';

import { callRestAPI } from '../api/rest-client';
import { LIBRARY_SEARCH_TOOL_SCHEMAS } from '../schemas';
import { type McpTool } from '../types/tool-types';

const READ_FIRST =
  'Read the harvest section of the sourcing skill before your first call.';

const HARVEST_SEARCHES = [
  {
    name: 'search_harvest_leads',
    endpoint: 'leads',
    description: `${READ_FIRST} Search people with Sales Navigator filters through Harvest; no LinkedIn seat needed. $0.004 per record, 1,000 per search. Writes the People tab and returns counts, never rows.`,
  },
  {
    name: 'search_harvest_accounts',
    endpoint: 'accounts',
    description: `${READ_FIRST} Search companies with Sales Navigator filters through Harvest (size and growth, revenue, department size, hiring); no LinkedIn seat needed. $0.004 per record, 1,000 per search. Writes the Companies tab and returns counts, never rows.`,
  },
] as const;

// Reads one page. ArxenaToolProvider checks the input, pages the search and
// sends the rows to the project tab.
export const harvestSearchTools: McpTool[] = HARVEST_SEARCHES.map(
  ({ name, endpoint, description }) => ({
    definition: {
      name,
      description,
      inputSchema: toToolJsonSchema(
        LIBRARY_SEARCH_TOOL_SCHEMAS[name],
      ) as McpTool['definition']['inputSchema'],
    },
    handler: async (args, config) => {
      const { page, limit, ...searchParameters } = args;

      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'harvest-search',
        endpoint,
        { searchParameters, page, limit },
      );
    },
  }),
);
