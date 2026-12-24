import { EXPORT_OR_DEDUPE_PROJECT_TAB_TOOL_NAME } from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-names.const';

import { callRestAPI } from '../api/rest-client';
import { McpTool } from '../types/tool-types';

const hasNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const BRIGHT_DATA_BUSINESS_SEARCH_TIMEOUT_MS = 300_000;

export const brightDataBusinessSearchTools: McpTool[] = [
  {
    definition: {
      name: EXPORT_OR_DEDUPE_PROJECT_TAB_TOOL_NAME,
      title: 'Export or dedupe a project tab',
      description:
        'Export a project Companies or People tab as CSV, or dedupe it against the CRM. There is no list: the tab is the result store. Pass projectId and tab. dedupe marks matched rows with otherFields.inCrm, or removes them with remove: true. Never read the whole tab into the conversation.',
      annotations: { readOnlyHint: false },
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['export', 'dedupe'],
            description: 'export the tab as CSV, or dedupe it against the CRM',
          },
          projectId: {
            type: 'string',
            description: 'Required. The project whose tab to act on',
          },
          tab: {
            type: 'string',
            enum: ['companies', 'people'],
            description: 'Which project tab to export or dedupe',
          },
          against: {
            type: 'string',
            enum: ['crm'],
            description: 'dedupe only: compare with existing CRM records',
          },
          remove: {
            type: 'boolean',
            description:
              'dedupe only: drop matching rows instead of only marking them',
          },
        },
        required: ['action', 'tab'],
      },
    },
    handler: async (args, config) =>
      callRestAPI(
        config.baseUrl,
        config.apiToken,
        'export-or-dedupe-project-tab',
        'run',
        {
          action: args.action,
          projectId: hasNonEmptyString(args.projectId)
            ? args.projectId.trim()
            : undefined,
          tab: args.tab,
          against: hasNonEmptyString(args.against) ? args.against : undefined,
          remove: typeof args.remove === 'boolean' ? args.remove : undefined,
        },
        undefined,
        BRIGHT_DATA_BUSINESS_SEARCH_TIMEOUT_MS,
      ),
  },
];
