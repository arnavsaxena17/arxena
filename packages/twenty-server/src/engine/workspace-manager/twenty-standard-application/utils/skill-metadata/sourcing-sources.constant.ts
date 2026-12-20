// One entry per sourcing provider. The sourcing skill's provider maps, source
// order, source profiles, learn_tools lists and limits are rendered from here
// (render-sourcing-sources.util.ts), so a fact about a source is written once.
// Strings may use {{fact: source-key.name}} to quote another entry's fact.

import {
  RUN_SOURCING_QUERY_TOOL_NAME,
  RESOLVE_COMPANY_FROM_RAW_NAME_TOOL_NAME,
  SEARCH_APOLLO_COMPANIES_TOOL_NAME,
  SEARCH_APOLLO_PEOPLE_TOOL_NAME,
  SEARCH_COMPANIES_INDEX_TOOL_NAME,
  SEARCH_EXA_APP_TOOL_NAME,
  SEARCH_PEOPLE_INDEX_TOOL_NAME,
  SEARCH_WIKIDATA_COMPANIES_TOOL_NAME,
} from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-names.const';

export type SourcingEntity = 'people' | 'companies';

// How much a stated limit can be trusted: measured or set in code, experience,
// or only an example to calibrate on
export type SourcingFactStanding =
  | 'firm'
  | 'heuristic'
  | 'illustrative'
  | 'unknown';

export type SourcingSourceUse = {
  // Rendered in the Tool(s) column, markdown allowed
  tools: string;
  bestFor: string;
  requires: string;
  // Added to the learn_tools list of the entity's section
  learnTools: string[];
  // The provider flag strips `<prefix>-provider-row` and
  // `<prefix>-learn-tools-line` (search-tools-config.ts). None means always on.
  markerPrefix?: string;
  // Name in the Source order table
  orderLabel?: string;
};

export type SourcingSourceProfile = {
  name: string;
  strongFor: string;
  blindSpots: string;
  limit: { standing: SourcingFactStanding; text: string };
};

export type SourcingSource = {
  key: string;
  label: string;
  // Position in the Source order table; none means not in the order
  rank?: number;
  facts?: Readonly<Record<string, string>>;
  // Rendered by {{sources: limits <key>}} as "Limits and exhaustion"
  limits?: string;
  people?: SourcingSourceUse;
  companies?: SourcingSourceUse;
  profile?: SourcingSourceProfile;
};

// Learned last by each entity, so a stripped line never leaves a trailing comma
export const SOURCING_ALWAYS_LEARNED_TOOLS: Readonly<
  Record<SourcingEntity, readonly string[]>
> = {
  people: ['read_project_people'],
  companies: ['read_project_companies'],
};

export const SOURCING_SOURCES: readonly SourcingSource[] = [
  {
    key: 'bright-data',
    label: 'Bright Data',
    rank: 1,
    facts: {
      costPerRecord: '$0.002',
      maxRows: '1,100',
    },
    limits:
      'One query returns at most {{fact: bright-data.maxRows}} rows; past that the result says `capped`, so slice the query by city, title words or size band. The filtered (ludicrous) search pages by offset and resumes from its cursor or `resumeQueryId`; `variant: "instant"` is one page with no cursor. Billing is {{fact: bright-data.costPerRecord}} per returned record. Running the same query again returns only rows already in the list: more rows need different title words, cities or size bands.',
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "bright-data"\`, \`entity: "people"\`)`,
      bestFor:
        'People sets described by title, employer, industry, skills or location ("MD or CEO of QSR restaurants in India") as `query.filters`, {{fact: bright-data.costPerRecord}}/record; **or** one person by LinkedIn URL, or a quick probe of a name, with `variant: "instant"`',
      requires: '`BRIGHT_DATA_API_KEY` set',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      markerPrefix: 'search-bright-data-people',
      orderLabel: 'Bright Data people',
    },
    companies: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "bright-data"\`, \`entity: "company"\`)`,
      bestFor:
        'Company sets described by industry, location, size or funding as `query.filters` ({{fact: bright-data.costPerRecord}}/record); **or** one company by website (`stripe.com`) or LinkedIn URL, or a quick probe of a name, with `variant: "instant"`',
      requires: '`BRIGHT_DATA_API_KEY` set',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      markerPrefix: 'search-bright-data-companies',
      orderLabel: 'Bright Data companies',
    },
    profile: {
      name: 'Bright Data people / companies',
      strongFor: 'Default for populations and company lists',
      blindSpots: 'Staleness differs by field; see below',
      limit: {
        standing: 'firm',
        text: '{{fact: bright-data.maxRows}} rows per query, {{fact: bright-data.costPerRecord}} per record',
      },
    },
  },
  {
    key: 'serp',
    label: 'Google SERP',
    rank: 2,
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "serp"\`, \`entity: "people"\`)`,
      bestFor:
        'A company name plus designation ("plant head Clariant Chemicals"); names and snippets, often without a LinkedIn URL',
      requires: 'Google SERP enabled (server config)',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      markerPrefix: 'search-serp-people',
      orderLabel: 'Google SERP people results',
    },
    companies: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "serp"\`, \`entity: "company"\`)`,
      bestFor:
        "A company's LinkedIn page, to find its LinkedIn URL; confirm the name matches",
      requires: 'Google SERP enabled (server config)',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      markerPrefix: 'search-serp-companies',
      orderLabel: 'Google SERP',
    },
    profile: {
      name: 'Google SERP',
      strongFor: 'Company plus designation handles',
      blindSpots: 'Snippets only, often no LinkedIn URL',
      limit: { standing: 'heuristic', text: 'cap unknown, same stop rule' },
    },
  },
  {
    key: 'web-llm',
    label: 'LLM web search',
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "web-llm"\`, \`entity: "people"\`)`,
      bestFor:
        'Lists no database covers: speakers, award winners, people named in the news. Up to 20 rows, each with the page that named it',
      requires: 'Perplexity configured',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'LLM web search',
    },
    companies: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "web-llm"\`, \`entity: "company"\`)`,
      bestFor:
        'Companies named on the web for a theme no filter expresses ("AI-first insurers in India"). Up to 20 rows with evidence',
      requires: 'Perplexity configured',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'LLM web search',
    },
    profile: {
      name: 'LLM web search',
      strongFor: 'Themes and events no structured source filters on',
      blindSpots: 'Short lists; rows often lack a LinkedIn URL',
      limit: { standing: 'heuristic', text: 'about 20 rows per query' },
    },
  },
  {
    key: 'linkedin',
    label: 'LinkedIn / Unipile',
    rank: 3,
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "linkedin"\`, \`entity: "people"\`, \`variant\`: classic, sales_navigator or recruiter)`,
      bestFor: 'Live LinkedIn people (classic / Sales Nav / Recruiter)',
      requires: 'Connected LinkedIn Unipile account',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'LinkedIn via Unipile',
    },
    companies: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "linkedin"\`, \`entity: "company"\`, \`variant\`: classic or sales_navigator)`,
      bestFor:
        'Live LinkedIn company results; `has_job_offers`, geo/industry facets',
      requires: 'Connected LinkedIn Unipile account',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'LinkedIn via Unipile',
    },
    profile: {
      name: 'LinkedIn (Unipile)',
      strongFor: 'Named lists, Sales Nav facets, pasted URLs',
      blindSpots:
        'Account is rate-limited; the seat picks the variant when omitted; Recruiter has no company search',
      limit: {
        standing: 'firm',
        text: '1,000 results per search, free; Unipile cursors expire, so a resume may re-run from the saved page',
      },
    },
  },
  {
    key: 'harvest',
    label: 'Harvest',
    rank: 4,
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "harvest"\`, \`entity: "people"\`)`,
      bestFor: 'Sales Navigator people filters without a seat; paid',
      requires: 'Harvest configured',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'Harvest',
    },
    companies: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "harvest"\`, \`entity: "company"\`)`,
      bestFor:
        'Sales Navigator company filters: headcount, growth, revenue, hiring; paid',
      requires: 'Harvest configured',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'Harvest',
    },
    profile: {
      name: 'Harvest',
      strongFor: 'Sales Navigator filters without a LinkedIn seat',
      blindSpots: '$0.004 per record; no lead or account lists',
      limit: {
        standing: 'firm',
        text: '1,000 per search, $0.004 per record; each page is budget-checked',
      },
    },
  },
  {
    key: 'apollo',
    label: 'Apollo',
    rank: 5,
    people: {
      tools: `\`${SEARCH_APOLLO_PEOPLE_TOOL_NAME}\``,
      bestFor:
        'Firmographic people search: title, company, headcount, location, keywords; emails/phones',
      requires: 'Apollo connected (server config)',
      learnTools: [SEARCH_APOLLO_PEOPLE_TOOL_NAME],
      markerPrefix: 'search-apollo-people',
      orderLabel: 'Apollo',
    },
    companies: {
      tools: `\`${SEARCH_APOLLO_COMPANIES_TOOL_NAME}\``,
      bestFor:
        'Firmographic company search: industry, headcount, location, keywords; richest company metadata',
      requires: 'Apollo connected (server config)',
      learnTools: [SEARCH_APOLLO_COMPANIES_TOOL_NAME],
      markerPrefix: 'search-apollo-companies',
      orderLabel: 'Apollo',
    },
    profile: {
      name: 'Apollo',
      strongFor: 'Firmographic search with contact data',
      blindSpots: 'Contact data is contact enrichment, not sourcing',
      limit: { standing: 'heuristic', text: 'cap unknown, same stop rule' },
    },
  },
  {
    key: 'exa',
    label: 'Exa',
    people: {
      tools: `\`${SEARCH_EXA_APP_TOOL_NAME}\``,
      bestFor: 'Web/AI search for hard-to-find people; `category: "people"`',
      requires: '`EXA_API_KEY` set',
      learnTools: [SEARCH_EXA_APP_TOOL_NAME],
      markerPrefix: 'search-exa-people',
    },
    companies: {
      tools: `\`${SEARCH_EXA_APP_TOOL_NAME}\``,
      bestFor:
        'Web/AI search for hard-to-find or new companies; `category: "company"`',
      requires: '`EXA_API_KEY` set',
      learnTools: [SEARCH_EXA_APP_TOOL_NAME],
      markerPrefix: 'search-exa-companies',
    },
    profile: {
      name: 'Exa',
      strongFor: 'Niche public people, speakers, authors, new companies',
      blindSpots: 'Title, URL and snippet only',
      limit: { standing: 'heuristic', text: 'cap unknown' },
    },
  },
  {
    key: 'wikidata',
    label: 'Wikidata',
    companies: {
      tools: `\`${SEARCH_WIKIDATA_COMPANIES_TOOL_NAME}\``,
      bestFor:
        'Fallback facts for a known domain/URL when Bright Data instant domain lookup returns nothing (HQ, industry, employees, CEO)',
      requires: 'Public Wikidata API (no key)',
      learnTools: [SEARCH_WIKIDATA_COMPANIES_TOOL_NAME],
      markerPrefix: 'search-wikidata-companies',
    },
    profile: {
      name: 'Wikidata',
      strongFor: 'Firmographics for a known domain',
      blindSpots: 'Not a crawler',
      limit: { standing: 'firm', text: 'free, no key' },
    },
  },
  {
    key: 'internal-index',
    label: 'Internal index',
    people: {
      tools: `\`${SEARCH_PEOPLE_INDEX_TOOL_NAME}\``,
      bestFor: 'Dedupe against people already in the workspace',
      requires: 'Elasticsearch index',
      learnTools: [SEARCH_PEOPLE_INDEX_TOOL_NAME],
      markerPrefix: 'search-people-index',
    },
    companies: {
      tools: `\`${SEARCH_COMPANIES_INDEX_TOOL_NAME}\``,
      bestFor: 'Free-text company search across ES indices',
      requires: 'Elasticsearch index',
      learnTools: [SEARCH_COMPANIES_INDEX_TOOL_NAME],
      markerPrefix: 'search-companies-index',
    },
  },
  {
    key: 'google-maps',
    label: 'Google Maps',
    facts: {
      costPerThousand: '$1.50',
      costPerRecord: '$0.0015',
    },
    companies: {
      tools:
        '`app_plan_local_business_city_coverage`, `app_fetch_and_upsert_local_businesses`',
      bestFor:
        'Outlets you can walk into across a city (hotels, restaurants, clinics, stores); Bright Data Google Maps, about {{fact: google-maps.costPerThousand}} per 1,000 records. See "Places on a map" in `companies`',
      requires: '`BRIGHT_DATA_API_KEY` set',
      learnTools: [],
    },
  },
  {
    key: 'raw-name-resolver',
    label: 'Raw → std name',
    companies: {
      tools: `\`${RESOLVE_COMPANY_FROM_RAW_NAME_TOOL_NAME}\``,
      bestFor:
        'Standardize a messy employer string to one best company profile (`std_company_data_scores`)',
      requires: 'Elasticsearch (`ES_ENDPOINT`)',
      learnTools: [RESOLVE_COMPANY_FROM_RAW_NAME_TOOL_NAME],
    },
  },
  {
    key: 'naukri',
    label: 'Naukri',
    rank: 6,
    people: {
      tools: `\`${RUN_SOURCING_QUERY_TOOL_NAME}\` (\`source: "naukri"\`, \`entity: "people"\`, \`variant\`: resdex or hiring)`,
      bestFor:
        'Indian mid-level and plant roles: `resdex` reads the open Resdex search (snapshots, no contacts); `hiring` downloads the applies Excel (email, phone, screening answers)',
      requires:
        'Recruiter logged in to Naukri in the computer browser (MFA QR), with the search or applies list open',
      learnTools: [RUN_SOURCING_QUERY_TOOL_NAME],
      orderLabel: 'Naukri (Resdex / Hiring)',
    },
    profile: {
      name: 'Naukri',
      strongFor:
        'Mid-level and plant-level roles in India; phone, email and CV reachable',
      blindSpots:
        'Resdex rows are snapshots; a full Resdex profile costs a credit; the pool can grow between pages',
      limit: {
        standing: 'firm',
        text: '160 per page, 1,000 rows per query; full-profile credits capped per project',
      },
    },
  },
];
