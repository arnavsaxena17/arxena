import { callRestAPI } from '../api/rest-client';
import { McpTool } from '../types/tool-types';

const hasNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const toOptionalNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const toOptionalBoolean = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

const LOCAL_BUSINESS_ACTIONS = [
  'search',
  'nearby',
  'details',
  'autocomplete',
] as const;

type LocalBusinessAction = (typeof LOCAL_BUSINESS_ACTIONS)[number];

export const localBusinessDataTools: McpTool[] = [
  {
    definition: {
      name: 'local_businesses',
      title: 'Local businesses',
      description:
        'Google Maps local businesses / POIs (OpenWeb Ninja Local Business Data). Pick action: search (query text, e.g. "Hotels in San Francisco, USA"), nearby (query + lat/lng), details (businessIds, up to 20), autocomplete (partial place/business/query text). Credits are charged per business returned; extractEmailsAndContacts adds extra credits.',
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [...LOCAL_BUSINESS_ACTIONS],
            description:
              'search: query text; nearby: query + lat/lng; details: businessIds; autocomplete: partial query text',
          },
          query: {
            type: 'string',
            description:
              'Search query (search/nearby/autocomplete), e.g. "Hotels in San Francisco, USA" or "coffee shops"',
          },
          lat: { type: 'number', description: 'nearby: center latitude' },
          lng: { type: 'number', description: 'nearby: center longitude' },
          zoom: {
            type: 'number',
            description: 'search: optional map zoom level',
          },
          limit: {
            type: 'number',
            description:
              'search/nearby: max businesses to return (1-500, default 20)',
          },
          businessIds: {
            type: 'array',
            description: 'details: array of business ids (max 20)',
            items: { type: 'string' },
          },
          extractEmailsAndContacts: {
            type: 'boolean',
            description:
              'search/nearby/details: scrape emails/socials (extra credit per business with a website; details default true)',
          },
          extractShareLink: {
            type: 'boolean',
            description: 'details: extract share link when true',
          },
          verified: {
            type: 'boolean',
            description: 'search: only verified businesses when true',
          },
          businessStatus: {
            type: 'string',
            description:
              'search: comma-separated OPEN,CLOSED_TEMPORARILY,CLOSED',
          },
          subtypes: {
            type: 'string',
            description: 'search: optional subtype filter',
          },
          language: {
            type: 'string',
            description: 'Language code (default en)',
          },
          region: { type: 'string', description: 'Region code (default us)' },
        },
        required: ['action'],
      },
    },
    handler: async (args, config) => {
      const action = args.action as LocalBusinessAction;

      if (!LOCAL_BUSINESS_ACTIONS.includes(action)) {
        throw new Error(
          `action must be one of ${LOCAL_BUSINESS_ACTIONS.join(', ')}`,
        );
      }

      const language = hasNonEmptyString(args.language)
        ? args.language
        : undefined;
      const region = hasNonEmptyString(args.region) ? args.region : undefined;

      if (action === 'details') {
        const businessIds = Array.isArray(args.businessIds)
          ? args.businessIds.filter(hasNonEmptyString)
          : [];

        if (businessIds.length === 0) {
          throw new Error('businessIds must be a non-empty array of strings');
        }

        return callRestAPI(
          config.baseUrl,
          config.apiToken,
          'local-business-data',
          'business-details',
          {
            businessIds: businessIds.slice(0, 20),
            extractEmailsAndContacts:
              toOptionalBoolean(args.extractEmailsAndContacts) ?? true,
            extractShareLink: toOptionalBoolean(args.extractShareLink),
            language,
            region,
          },
        );
      }

      if (!hasNonEmptyString(args.query)) {
        throw new Error('query is required');
      }

      if (action === 'autocomplete') {
        return callRestAPI(
          config.baseUrl,
          config.apiToken,
          'local-business-data',
          'autocomplete',
          { query: args.query, language, region },
        );
      }

      if (action === 'nearby') {
        if (typeof args.lat !== 'number' || typeof args.lng !== 'number') {
          throw new Error('lat and lng are required numbers');
        }

        return callRestAPI(
          config.baseUrl,
          config.apiToken,
          'local-business-data',
          'search-nearby',
          {
            query: args.query,
            lat: args.lat,
            lng: args.lng,
            limit: toOptionalNumber(args.limit),
            language,
            region,
            extractEmailsAndContacts: toOptionalBoolean(
              args.extractEmailsAndContacts,
            ),
          },
        );
      }

      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'local-business-data',
        'search',
        {
          query: args.query,
          limit: toOptionalNumber(args.limit),
          lat: toOptionalNumber(args.lat),
          lng: toOptionalNumber(args.lng),
          zoom: toOptionalNumber(args.zoom),
          language,
          region,
          extractEmailsAndContacts: toOptionalBoolean(
            args.extractEmailsAndContacts,
          ),
          verified: toOptionalBoolean(args.verified),
          businessStatus: hasNonEmptyString(args.businessStatus)
            ? args.businessStatus
            : undefined,
          subtypes: hasNonEmptyString(args.subtypes)
            ? args.subtypes
            : undefined,
        },
      );
    },
  },
];
