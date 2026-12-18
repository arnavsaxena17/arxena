/**
 * MCP tool input schema descriptors and input/output types.
 * Used by the Arxena tool library to build inputSchema from a single source of truth
 * and to type tool handlers.
 */

export type McpInputFieldType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'object'
  | 'array';

export type McpInputFieldDescriptor = {
  key: string;
  type: McpInputFieldType;
  description: string;
  required: boolean;
};

/** Descriptor for find_person tool input. */
export const FIND_PERSON_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'name',
      type: 'string',
      description: 'Partial or full name to search for',
      required: false,
    },
    {
      key: 'email',
      type: 'string',
      description: 'Email address (exact match)',
      required: false,
    },
    {
      key: 'phone',
      type: 'string',
      description: 'Phone number (partial match)',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum results (default: 20)',
      required: false,
    },
  ] as const;

export type FindPersonInput = {
  name?: string;
  email?: string;
  phone?: string;
  limit?: number;
};

export type FindPersonCandidateSummary = {
  candidateId: string;
  candidateName?: string;
  status?: string;
  projectId?: string;
  jobName?: string;
};

// export type FindPersonResultItem = {
//   personId: string;
//   firstName?: string;
//   lastName?: string;
//   phone?: string;
//   email?: string;
//   city?: string;
//   jobTitle?: string;
//   salary?: string;
//   linkedinUrl?: string;
//   candidates: FindPersonCandidateSummary[];
// };

// export type FindPersonResult = {
//   count: number;
//   people: FindPersonResultItem[];
// };

/** Descriptor for update_contact_info tool input. */
export const UPDATE_CONTACT_INFO_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'personId',
      type: 'string',
      description: 'The person ID to update',
      required: true,
    },
    {
      key: 'phoneNumber',
      type: 'string',
      description: 'New phone number with country code (e.g. "+919876543210")',
      required: false,
    },
    {
      key: 'email',
      type: 'string',
      description: 'New email address',
      required: false,
    },
    { key: 'city', type: 'string', description: 'New city', required: false },
    {
      key: 'firstName',
      type: 'string',
      description: 'Updated first name',
      required: false,
    },
    {
      key: 'lastName',
      type: 'string',
      description: 'Updated last name',
      required: false,
    },
    {
      key: 'jobTitle',
      type: 'string',
      description: 'Updated job title',
      required: false,
    },
    {
      key: 'salary',
      type: 'string',
      description: 'Updated salary (as a string)',
      required: false,
    },
  ] as const;

export type UpdatedPersonSchema = {
  city: 'string';
  name: {
    firstName: 'string';
    lastName: 'string';
  };
  id: 'string';
  emails: {
    primaryEmail: 'string';
  };
  phones: {
    primaryPhoneNumber: 'string';
  };
};
export type UpdateContactInfoInput = {
  personId: string;
  phoneNumber?: string;
  email?: string;
  city?: string;
  firstName?: string;
  lastName?: string;
  jobTitle?: string;
  salary?: string;
};

export type UpdateContactInfoResult = {
  success: boolean;
  updatedPerson: unknown;
  message: string;
};

/** Descriptor for get_candidate_fields_for_project tool input. */
export const GET_CANDIDATE_FIELDS_FOR_JOB_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'The job ID to get candidate fields for',
      required: true,
    },
  ] as const;

export type GetCandidateFieldsForJobInput = {
  projectId: string;
};

/** Descriptor for get_candidate_field_values tool input. */
export const GET_CANDIDATE_FIELD_VALUES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID to get field values for',
      required: true,
    },
  ] as const;

export type GetCandidateFieldValuesInput = {
  candidateId: string;
};

export type CandidateFieldValueResultItem = {
  id: string;
  value?: string;
  fieldName?: string;
  fieldLabel?: string;
};

export type GetCandidateFieldValuesResult = {
  count: number;
  fieldValues: CandidateFieldValueResultItem[];
};

/** Descriptor for enrich_contact_from_data tool input. */
export const ENRICH_CONTACT_FROM_DATA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'contactData',
      type: 'object',
      description:
        'The enrichment data object. Should contain contact details, work history, etc.',
      required: true,
    },
  ] as const;

export type EnrichContactFromDataInput = {
  contactData: Record<string, unknown>;
};

/** Descriptor for upload_profiles_to_crm tool input. */
export const UPLOAD_PROFILES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'Project ID to attach candidates to',
      required: true,
    },
    {
      key: 'jobName',
      type: 'string',
      description: 'Project name',
      required: true,
    },
    {
      key: 'data_source',
      type: 'string',
      description:
        'Source e.g. profile_data_naukri, linkedin_search, linkedin_premium',
      required: false,
    },
    {
      key: 'candidates',
      type: 'object',
      description: 'Array of candidate profile objects',
      required: false,
    },
    {
      key: 'recruiterId',
      type: 'string',
      description: 'Recruiter workspace member ID',
      required: false,
    },
    {
      key: 'json_data',
      type: 'object',
      description: 'Alternative: raw JSON data with users/candidates',
      required: false,
    },
  ] as const;

/** Descriptor for post_candidates tool input. */
export const POST_CANDIDATES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'job_id',
      type: 'string',
      description: 'Project ID',
      required: true,
    },
    {
      key: 'job_name',
      type: 'string',
      description: 'Project name',
      required: true,
    },
    {
      key: 'data',
      type: 'object',
      description:
        'Array of candidate profile objects (PersonCandidateDraft shape)',
      required: true,
    },
    {
      key: 'data_source',
      type: 'string',
      description: 'Source identifier',
      required: false,
    },
    {
      key: 'recruiterId',
      type: 'string',
      description: 'Recruiter workspace member ID',
      required: false,
    },
    {
      key: 'timestamp',
      type: 'string',
      description: 'ISO timestamp',
      required: false,
    },
  ] as const;

/** Descriptor for process_filter_description tool input. */
export const PROCESS_FILTER_DESCRIPTION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'filterDescription',
      type: 'string',
      description: 'Natural language filter (e.g. salary > 40L)',
      required: true,
    },
    {
      key: 'otherFieldKeys',
      type: 'object',
      description: 'Available candidate otherFields keys for validation',
      required: false,
    },
  ] as const;

/** Descriptor for process_ai_filters tool input. */
export const PROCESS_AI_FILTERS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'Project ID',
      required: true,
    },
    {
      key: 'aiFilters',
      type: 'object',
      description: 'Array of AI filter configs',
      required: false,
    },
    {
      key: 'enrichments',
      type: 'object',
      description: 'Alternative to aiFilters',
      required: false,
    },
    {
      key: 'selectedRecordIds',
      type: 'object',
      description: 'Candidate/record IDs to apply filters to',
      required: false,
    },
    {
      key: 'objectNameSingular',
      type: 'string',
      description: 'Object name',
      required: false,
    },
  ] as const;

/** Descriptor for parse_job_description tool input. */
export const PARSE_JOB_DESCRIPTION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'jobDescription',
      type: 'string',
      description: 'Raw job description text',
      required: false,
    },
    {
      key: 'filePath',
      type: 'string',
      description: 'Path to JD file',
      required: false,
    },
  ] as const;

/** Descriptor for resolve_parameters tool input (candidate-search). */
export const RESOLVE_PARAMETERS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchParameters',
      type: 'object',
      description: 'Search parameters object',
      required: true,
    },
    {
      key: 'searchType',
      type: 'string',
      description: 'One of: classic, sales_navigator, recruiter',
      required: true,
    },
    {
      key: 'searchCategory',
      type: 'string',
      description: 'One of: people, companies, posts, jobs',
      required: true,
    },
  ] as const;

/** Descriptor for send_chat tool input. */
export const SEND_CHAT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] = [
  {
    key: 'candidateId',
    type: 'string',
    description: 'Candidate ID to send message to',
    required: true,
  },
  {
    key: 'message',
    type: 'string',
    description: 'Message content',
    required: true,
  },
  {
    key: 'phoneNumber',
    type: 'string',
    description: 'Optional phone number override',
    required: false,
  },
] as const;

/** Descriptor for share_jd_to_candidate tool input. */
export const SHARE_JD_TO_CANDIDATE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'Candidate ID',
      required: true,
    },
    {
      key: 'projectId',
      type: 'string',
      description: 'Project ID',
      required: true,
    },
    {
      key: 'jdContent',
      type: 'string',
      description: 'JD text or reference',
      required: false,
    },
  ] as const;

// ==================== Arx Chat Tools ====================

/** Descriptor for get_all_messages_by_candidate_id tool input. */
export const GET_ALL_MESSAGES_BY_CANDIDATE_ID_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'Candidate ID',
      required: true,
    },
  ] as const;

export const FETCH_LINKEDIN_MESSAGES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description:
        'LinkedIn profile URL (e.g. https://www.linkedin.com/in/jane-doe). Prefer this or linkedinProfileId.',
      required: false,
    },
    {
      key: 'linkedinProfileId',
      type: 'string',
      description: 'LinkedIn /in/slug or provider_id when URL is unavailable',
      required: false,
    },
    {
      key: 'candidateId',
      type: 'string',
      description:
        'Optional CRM candidate id — used to resolve LinkedIn URL and persist transcript',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Max messages to return (1-250, default 50)',
      required: false,
    },
    {
      key: 'linkedinApi',
      type: 'string',
      description:
        'classic (default), sales_navigator, or recruiter. Use sales_navigator for Sales Navigator inbox chats (resolves ACwAA attendee id).',
      required: false,
    },
    {
      key: 'forceRefresh',
      type: 'boolean',
      description:
        'When true, skip the local chatMessage transcript cache and always fetch from Unipile',
      required: false,
    },
    {
      key: 'workspaceMemberId',
      type: 'string',
      description:
        'Optional workspace member whose LinkedIn Unipile account to use (defaults to current user)',
      required: false,
    },
  ] as const;

export const VISIT_LINKEDIN_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description:
        'LinkedIn profile URL (e.g. https://www.linkedin.com/in/jane-doe). Prefer this or linkedinProfileId.',
      required: false,
    },
    {
      key: 'linkedinProfileId',
      type: 'string',
      description: 'LinkedIn /in/slug or provider_id when URL is unavailable',
      required: false,
    },
    {
      key: 'candidateId',
      type: 'string',
      description:
        'Optional CRM candidate id — used to resolve LinkedIn URL / profile id',
      required: false,
    },
    {
      key: 'workspaceMemberId',
      type: 'string',
      description:
        'Optional workspace member whose LinkedIn Unipile account to use (defaults to any connected member)',
      required: false,
    },
  ] as const;

/** Descriptor for upload_jd tool input. */
export const UPLOAD_JD_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] = [
  {
    key: 'projectId',
    type: 'string',
    description: 'Project ID',
    required: true,
  },
  {
    key: 'filePath',
    type: 'string',
    description: 'Path or reference to JD file',
    required: false,
  },
  {
    key: 'content',
    type: 'string',
    description: 'Optional raw JD content',
    required: false,
  },
] as const;

/** Descriptor for attach_file_to_project tool input. */
export const ATTACH_FILE_TO_PROJECT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description:
        'Project ID to attach the file to. Defaults to the project this chat is on.',
      required: false,
    },
    {
      key: 'fileId',
      type: 'string',
      description:
        'Id of the attached file, from the "[Attached file: <name> fileId=<id>]" line.',
      required: true,
    },
    {
      key: 'name',
      type: 'string',
      description: 'Optional display name for the attachment',
      required: false,
    },
    {
      key: 'parseJd',
      type: 'boolean',
      description:
        'Parse the file as a job description and fill the project fields. Defaults to true.',
      required: false,
    },
  ] as const;

/** Descriptor for send_whatsapp_file tool input. */
export const SEND_WHATSAPP_FILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'fileId',
      type: 'string',
      description:
        'Id of the attached file, from the "[Attached file: <name> fileId=<id>]" line.',
      required: true,
    },
    {
      key: 'caption',
      type: 'string',
      description: 'Optional message to send with the file',
      required: false,
    },
    {
      key: 'to',
      type: 'string',
      description:
        'Optional phone number. Defaults to the recruiter this chat is with.',
      required: false,
    },
  ] as const;

/** Descriptor for get_candidates_by_project_id tool input. */
export const GET_CANDIDATES_BY_JOB_ID_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'Project ID',
      required: true,
    },
  ] as const;

/** Descriptor for send_bulk_chats_by_candidate_ids tool input. */
export const SEND_BULK_CHATS_BY_CANDIDATE_IDS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateIds',
      type: 'object',
      description: 'List of candidate IDs',
      required: true,
    },
    {
      key: 'message',
      type: 'string',
      description: 'Message content',
      required: true,
    },
  ] as const;

// ==================== Candidate Search Tools ====================

/** Descriptor for generate_search_parameters tool input (free-text requirement only; org-chart uses POST /org-chart/generate-unresolved-search-parameters). */
export const GENERATE_SEARCH_PARAMETERS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedJobDescription',
      type: 'object',
      description: 'Output from parse_job_description, Default is null.',
      required: false,
    },
    {
      key: 'searchType',
      type: 'string',
      description:
        'One of: classic, sales_navigator, recruiter. Default is classic.',
      required: true,
    },
    {
      key: 'prompt',
      type: 'string',
      description: 'Prompt for generating search parameters',
      required: true,
    },
    {
      key: 'searchCategory',
      type: 'string',
      description: 'One of: people, companies, posts, jobs. Default is people.',
      required: true,
    },
  ] as const;

// ==================== Org Chart Tools ====================

/** Descriptor for get_org_chart tool input. */
export const GET_ORG_CHART_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyId',
      type: 'string',
      description:
        'The company ID to fetch org chart for (optional if companyName provided)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name to search for (required if companyId not provided)',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description:
        'Filter org chart by country (e.g., "India", "United States")',
      required: false,
    },
    {
      key: 'functionRoot',
      type: 'string',
      description:
        'Filter org chart by function/department (e.g., "Engineering", "Sales")',
      required: false,
    },
  ] as const;

/** Descriptor for search_org_charts_by_country tool input. */
export const SEARCH_ORG_CHARTS_BY_COUNTRY_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyId',
      type: 'string',
      description:
        'The company ID to search org charts for (optional if companyName provided)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name to search for (required if companyId not provided)',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Country to filter by (e.g., "India", "United States")',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return (default: 10)',
      required: false,
    },
  ] as const;

/** Descriptor for search_org_charts_by_function tool input. */
export const SEARCH_ORG_CHARTS_BY_FUNCTION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyId',
      type: 'string',
      description:
        'The company ID to search org charts for (optional if companyName provided)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name to search for (required if companyId not provided)',
      required: false,
    },
    {
      key: 'functionRoot',
      type: 'string',
      description:
        'Function/department to filter by (e.g., "Engineering", "Sales", "Marketing")',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return (default: 10)',
      required: false,
    },
  ] as const;

/** Descriptor for list_org_chart_positions tool input. */
export const LIST_ORG_CHART_POSITIONS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyId',
      type: 'string',
      description:
        'The company ID to list positions for (optional if companyName provided)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name to search for (required if companyId not provided)',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Filter org chart by country before projecting positions',
      required: false,
    },
    {
      key: 'functionRoot',
      type: 'string',
      description:
        'Filter org chart by function/department before projecting positions',
      required: false,
    },
    {
      key: 'stdFunction',
      type: 'string',
      description: 'Keep only nodes with this std_function label',
      required: false,
    },
    {
      key: 'stdFunctionRoot',
      type: 'string',
      description: 'Keep only nodes with this std_function_root label',
      required: false,
    },
    {
      key: 'stdGrade',
      type: 'string',
      description:
        'Keep only nodes with this std_grade (entry, mid, leadership)',
      required: false,
    },
    {
      key: 'headlineContains',
      type: 'string',
      description: 'Case-insensitive substring match on node headline',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum positions to return (default: all matching)',
      required: false,
    },
  ] as const;

/** Descriptor for get_org_chart_node_people tool input. */
export const GET_ORG_CHART_NODE_PEOPLE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyId',
      type: 'string',
      description:
        'The company ID / slug of the open org chart (optional if companyName provided)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description: 'Company name (required if companyId not provided)',
      required: false,
    },
    {
      key: 'nodeKey',
      type: 'number',
      description:
        'Exact org-chart node key from list_org_chart_positions. Prefer this so people are tied to a specific node; taxonomy is resolved from that node when omitted.',
      required: false,
    },
    {
      key: 'stdFunction',
      type: 'string',
      description:
        'std_function label stamped on the node (e.g. product design, software). Optional when nodeKey is provided.',
      required: false,
    },
    {
      key: 'stdFunctionRoot',
      type: 'string',
      description:
        'std_function_root label (e.g. technology, sales). Optional when nodeKey is provided.',
      required: false,
    },
    {
      key: 'stdGrade',
      type: 'string',
      description: 'std_grade: entry, mid, or leadership',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Optional country filter',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum people to return (default 50)',
      required: false,
    },
  ] as const;

/** Descriptor for google_serp_search tool input. */
export const GOOGLE_SERP_SEARCH_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'query',
      type: 'string',
      description:
        'Google search query. Quote person + company, then the topic (e.g. "Julian Lord" "British Airways" AWS OR EC2).',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum organic results (default 8, max 10)',
      required: false,
    },
  ] as const;

// ==================== Elasticsearch Index Search Tools ====================

/** Descriptor for search_people_index tool input (Arxena people_all ES index). */
export const SEARCH_PEOPLE_INDEX_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'query',
      type: 'string',
      description:
        'Free-text search across name, title, company, function, and country',
      required: false,
    },
    {
      key: 'personName',
      type: 'string',
      description: 'Person name filter',
      required: false,
    },
    {
      key: 'jobTitle',
      type: 'string',
      description: 'Project title filter',
      required: false,
    },
    {
      key: 'companyId',
      type: 'string',
      description: 'Company slug/id filter (e.g. google)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description: 'Company name filter',
      required: false,
    },
    {
      key: 'website',
      type: 'string',
      description: 'Company website filter',
      required: false,
    },
    {
      key: 'stdFunction',
      type: 'string',
      description:
        'Standardized function child label (e.g. software engineering). Must match GET /people-api/taxonomy/tree.',
      required: false,
    },
    {
      key: 'stdGrade',
      type: 'string',
      description: 'Standardized grade: entry, mid, or leadership',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Location country filter',
      required: false,
    },
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'LinkedIn profile URL filter',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum results (default 20, max 100)',
      required: false,
    },
    {
      key: 'offset',
      type: 'number',
      description: 'Pagination offset',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for search_companies_index tool input (free_company_dataset, then std_company_data_scores). */
export const SEARCH_COMPANIES_INDEX_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'query',
      type: 'string',
      description:
        'Free-text search across company name, website, industry, and id',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description: 'Company name filter',
      required: false,
    },
    {
      key: 'companyId',
      type: 'string',
      description: 'Company slug/id filter',
      required: false,
    },
    {
      key: 'website',
      type: 'string',
      description: 'Company website filter',
      required: false,
    },
    {
      key: 'industry',
      type: 'string',
      description: 'Industry filter',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum results (default 20, max 100)',
      required: false,
    },
    {
      key: 'offset',
      type: 'number',
      description: 'Pagination offset',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for resolve_company_from_raw_name (std_company_data_scores CompanyCollector parity). */
export const RESOLVE_COMPANY_FROM_RAW_NAME_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'companyName',
      type: 'string',
      description: 'Single raw / messy company name to standardize',
      required: false,
    },
    {
      key: 'companyNames',
      type: 'array',
      description:
        'Batch of raw company names to resolve (max 50). Prefer over repeating single calls.',
      required: false,
    },
  ] as const;

/** Descriptor for search_wikidata_companies tool input. */
export const SEARCH_WIKIDATA_COMPANIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'domain',
      type: 'string',
      description:
        'Company website domain or URL (e.g. "clariant.com", "https://www.dow.com"). Preferred lookup via Wikidata P856 official website.',
      required: false,
    },
    {
      key: 'name',
      type: 'string',
      description:
        'Company name for wbsearchentities fallback when domain is unknown (e.g. "Dow Inc.").',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Max name-search candidates when using name (default 5)',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

// ==================== People API Tools ====================

/** Descriptor for search_people_by_job_title tool input. */
export const SEARCH_PEOPLE_BY_JOB_TITLE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'jobTitle',
      type: 'string',
      description:
        'Role utterance or title (e.g. "CEO at StayVista", "Head of Marketing"). Alias of search_people_api.naturalLanguage.',
      required: true,
    },
    {
      key: 'companyId',
      type: 'string',
      description: 'Company slug/id (e.g. salesforce, google)',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name (e.g. Salesforce). Optional if the company is already in jobTitle.',
      required: false,
    },
    {
      key: 'website',
      type: 'string',
      description: 'Company website domain (e.g. salesforce.com)',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Location country filter',
      required: false,
    },
    {
      key: 'dataSource',
      type: 'string',
      description:
        'Data source alias: omit or auto (resolve workspace member Unipile / API-key Sales Navigator seat), index, apollo, pdl, contactout, harvest, pool, unipile (unipile requires accountId unless resolved)',
      required: false,
    },
    {
      key: 'accountId',
      type: 'string',
      description:
        'Unipile LinkedIn account id. Required when dataSource is unipile.',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description:
        'Maximum results (default 20, max 500). Unipile paginates at up to 100 per page.',
      required: false,
    },
  ] as const;

/** Descriptor for search_people_api tool input. */
export const SEARCH_PEOPLE_API_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'naturalLanguage',
      type: 'string',
      description:
        'PRIMARY: role utterance such as "CEO at StayVista" or "CHRO at Apple". Taxonomy is resolved server-side. Company may be in the phrase or passed separately.',
      required: false,
    },
    {
      key: 'dataSource',
      type: 'string',
      description:
        'Data source alias: omit or auto (resolve workspace member Unipile / API-key Sales Navigator seat), index, apollo, pdl, contactout, harvest, pool, unipile (unipile requires accountId unless resolved)',
      required: false,
    },
    {
      key: 'accountId',
      type: 'string',
      description:
        'Unipile LinkedIn account id. Required when dataSource is unipile.',
      required: false,
    },
    {
      key: 'query',
      type: 'string',
      description:
        'Free-text search (not classified; prefer naturalLanguage for roles)',
      required: false,
    },
    {
      key: 'personName',
      type: 'string',
      description: 'Person name filter',
      required: false,
    },
    {
      key: 'jobTitle',
      type: 'string',
      description:
        'Literal job title keyword (not classified; prefer naturalLanguage)',
      required: false,
    },
    {
      key: 'companyId',
      type: 'string',
      description: 'Company slug/id filter',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description:
        'Company name filter. Required if naturalLanguage has no company.',
      required: false,
    },
    {
      key: 'website',
      type: 'string',
      description: 'Company website filter',
      required: false,
    },
    {
      key: 'stdFunction',
      type: 'string',
      description:
        'Standardized function child label (e.g. software engineering). Must match GET /people-api/taxonomy/tree.',
      required: false,
    },
    {
      key: 'stdGrade',
      type: 'string',
      description: 'Standardized grade: entry, mid, or leadership',
      required: false,
    },
    {
      key: 'country',
      type: 'string',
      description: 'Location country filter',
      required: false,
    },
    {
      key: 'searchUrl',
      type: 'string',
      description:
        'Optional LinkedIn people search URL: classic /search/results/people, Sales Nav /sales/search/people (incl. savedSearchId), Recruiter /talent/search. Harvest accepts Sales Nav people URLs only; Unipile/pool accept classic, Sales Nav, and Recruiter.',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description:
        'Maximum results (default 20, max 500). Unipile paginates at up to 100 per page.',
      required: false,
    },
  ] as const;

/** Shared optional title param for taxonomy list tools. */
export const LIST_TAXONOMY_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'title',
      type: 'string',
      description: 'Optional job title to classify',
      required: false,
    },
  ] as const;

export const LIST_TAXONOMY_SLICE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'function_root',
      type: 'string',
      description:
        'Function root to fetch child std_function labels for (e.g. technology, finance)',
      required: true,
    },
  ] as const;

export const EXPAND_JOB_TITLE_KEYWORDS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'jobTitle',
      type: 'string',
      description:
        'Job title to resolve, e.g. "Head of Procurement" or "Plant Manager"',
      required: true,
    },
    {
      key: 'companyName',
      type: 'string',
      description: 'Optional company name to bias the keyword set',
      required: false,
    },
  ] as const;

export const CLASSIFY_TAXONOMY_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'profile',
      type: 'string',
      description:
        'Caller-formatted profile text (Name, Title, Company, Summary, Current Experience). Max 5000 tokens. Prefer this over jobTitle when you have a full profile.',
      required: false,
    },
    {
      key: 'jobTitle',
      type: 'string',
      description:
        'Job title only. Use profile instead when formatted profile text is available.',
      required: false,
    },
  ] as const;

// ==================== LinkedIn Search Tools ====================

/** Descriptor for expand_companies tool input. */
export const EXPAND_COMPANIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedRequirement',
      type: 'object',
      description:
        'Parsed requirement object containing role, industry, location, company_type, etc.',
      required: true,
    },
  ] as const;

/** Descriptor for expand_job_titles tool input. */
export const EXPAND_JOB_TITLES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedRequirement',
      type: 'object',
      description:
        'Parsed requirement object containing role, industry, location, etc.',
      required: true,
    },
  ] as const;

/** Descriptor for search_apollo_people tool input. */
export const SEARCH_APOLLO_PEOPLE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'keywords',
      type: 'string',
      description: 'Free-text keywords query for Apollo people search',
      required: false,
    },
    {
      key: 'personTitles',
      type: 'array',
      description: 'Person title filters (e.g. ["Software Engineer", "CTO"])',
      required: false,
    },
    {
      key: 'organizationIds',
      type: 'array',
      description: 'Apollo organization_id filters (24-char IDs)',
      required: false,
    },
    {
      key: 'personLocations',
      type: 'array',
      description: 'Person location filters (e.g. ["India", "United States"])',
      required: false,
    },
    {
      key: 'organizationLocations',
      type: 'array',
      description: 'Organization location filters',
      required: false,
    },
    {
      key: 'includeSimilarTitles',
      type: 'boolean',
      description:
        'Whether Apollo should include similar titles (default true)',
      required: false,
    },
    {
      key: 'page',
      type: 'number',
      description: 'Page number (default 1)',
      required: false,
    },
    {
      key: 'perPage',
      type: 'number',
      description: 'Results per page (default 25; Apollo max 100)',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for search_apollo_companies tool input. */
export const SEARCH_APOLLO_COMPANIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'organizationName',
      type: 'string',
      description: 'Company name query for Apollo organization search',
      required: false,
    },
    {
      key: 'domains',
      type: 'array',
      description: 'Company domain filters (e.g. ["acme.com"])',
      required: false,
    },
    {
      key: 'organizationLocations',
      type: 'array',
      description: 'Organization location filters',
      required: false,
    },
    {
      key: 'page',
      type: 'number',
      description: 'Page number (default 1)',
      required: false,
    },
    {
      key: 'perPage',
      type: 'number',
      description: 'Results per page (default 10)',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_people tool input. */
export const SEARCH_LINKEDIN_PEOPLE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchType',
      type: 'string',
      description:
        'One of: classic, sales_navigator, recruiter. Optional: omitted, the server uses the account’s best seat. Pass the searchType generate_linkedin_query_set returned.',
      required: false,
    },
    {
      key: 'searchParameters',
      type: 'object',
      description:
        'LinkedIn search parameters in the shape of searchType, facets as ids. Prefer one queries[].searchParameters from generate_linkedin_query_set. Optional when url is provided.',
      required: false,
    },
    {
      key: 'url',
      type: 'string',
      description:
        'Optional LinkedIn people search URL (classic /search/results/people, Sales Nav /sales/search/people, Recruiter /talent/search). When set, Unipile runs search-from-URL.',
      required: false,
    },
    {
      key: 'query',
      type: 'string',
      description:
        'Natural language query for full search flow (optional if searchParameters provided)',
      required: false,
    },
    {
      key: 'parsedJD',
      type: 'object',
      description: 'Parsed job description (optional, used with query)',
      required: false,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor for continuing search',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

const HARVEST_SEARCH_PAGING_FIELDS: readonly McpInputFieldDescriptor[] = [
  {
    key: 'page',
    type: 'number',
    description:
      'Page to start from (25 rows a page, up to 100). Pass paging.nextPage from the previous call to continue.',
    required: false,
  },
  {
    key: 'limit',
    type: 'number',
    description:
      'Records to fetch this call (default 25, max 250). Billed at $0.004 per record returned.',
    required: false,
  },
  {
    key: 'projectId',
    type: 'string',
    description:
      'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
    required: false,
  },
];

/** Descriptor for search_harvest_leads tool input. */
export const SEARCH_HARVEST_LEADS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchParameters',
      type: 'object',
      description:
        'Harvest lead-search filters: pass one queries[i].searchParameters from generate_linkedin_query_set with provider harvest, unchanged. Text: search (LinkedIn operators), currentJobTitles, pastJobTitles, locations, companyHeadquarterLocations, schools, firstNames, lastNames, profileLanguages. Ids: industryIds, seniorityLevelIds, functionIds, yearsAtCurrentCompanyIds, yearsOfExperienceIds, companyHeadcount, geoIds. LinkedIn company URLs: currentCompanies, pastCompanies. Booleans: recentlyChangedJobs, postedOnLinkedin. Every filter has an exclude twin (excludeCurrentJobTitles, excludeLocations, excludeCurrentCompanies, excludeIndustryIds, excludeSeniorityLevelIds, excludeFunctionIds, excludeSchools, excludeCompanyHeadquarterLocations, excludeGeoIds, excludePastCompanies, excludePastJobTitles). salesNavUrl runs a pasted Sales Navigator people URL. Lists may be arrays. Unknown keys are dropped and reported in ignoredParameters.',
      required: true,
    },
    ...HARVEST_SEARCH_PAGING_FIELDS,
  ] as const;

/** Descriptor for search_harvest_accounts tool input. */
export const SEARCH_HARVEST_ACCOUNTS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchParameters',
      type: 'object',
      description:
        'Harvest account-search filters: pass one queries[i].searchParameters from generate_linkedin_query_set with provider harvest and category companies, unchanged. Text: search, headquarterLocations, headquarterGeoIds (LinkedIn geo ids). Ids: industryIds. Ranges: companyHeadcount (1-10, 11-50, 51-200, 201-500, 501-1000, 1001-5000, 5001-10000, 10001+), companyHeadcountGrowth ("min-max"), annualRevenue ("min-max;USD", millions), departmentHeadcount ("min-max;Engineering"), departmentHeadcountGrowth, numOfFollowers. jobOpportunities ("HIRING_ON_LINKEDIN"), accountActivities, fortune. Exclude twins: excludeHeadquarterLocations, excludeHeadquarterGeoIds, excludeIndustryIds, excludeCompanyHeadcount. No lead or account lists. Unknown keys are dropped and reported in ignoredParameters.',
      required: true,
    },
    ...HARVEST_SEARCH_PAGING_FIELDS,
  ] as const;

/** Descriptor for search_linkedin_companies tool input. */
export const SEARCH_LINKEDIN_COMPANIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchType',
      type: 'string',
      description:
        'One of: classic, sales_navigator. Optional: omitted, the server uses the account’s best seat. Ignored when url is provided.',
      required: false,
    },
    {
      key: 'searchParameters',
      type: 'object',
      description:
        'LinkedIn search parameters object. Optional when url is provided.',
      required: false,
    },
    {
      key: 'url',
      type: 'string',
      description:
        'Optional LinkedIn company search URL (classic /search/results/companies or Sales Navigator /sales/search/company). When set, Unipile runs search-from-URL instead of searchParameters.',
      required: false,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor for continuing search',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_jobs tool input. */
export const SEARCH_LINKEDIN_JOBS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchParameters',
      type: 'object',
      description: 'LinkedIn search parameters object',
      required: true,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor for continuing search',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_posts tool input. */
export const SEARCH_LINKEDIN_POSTS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'searchParameters',
      type: 'object',
      description: 'LinkedIn classic posts search parameters object',
      required: true,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor for continuing search',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_from_url tool input (Unipile search from pasted LinkedIn search URL). */
export const SEARCH_LINKEDIN_FROM_URL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'url',
      type: 'string',
      description:
        'LinkedIn search results URL from the browser (classic, Sales Navigator, or Recruiter)',
      required: true,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor for continuing search',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_continue tool input (next page of profiles/results). */
export const SEARCH_LINKEDIN_CONTINUE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'cursor',
      type: 'string',
      description: 'Cursor from a previous search_linkedin_* response',
      required: true,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of results to return per page',
      required: false,
    },
    {
      key: 'maxPages',
      type: 'number',
      description:
        'Follow the cursor on the server for up to this many pages (1 to 50) and return them as one result. Default 1.',
      required: false,
    },
    {
      key: 'maxRows',
      type: 'number',
      description:
        'With maxPages: stop once this many rows are collected (default 1000)',
      required: false,
    },
    {
      key: 'projectId',
      type: 'string',
      description:
        'Outreach project id. On Find, pass so results write to the project tab; omit only for preview or export-only.',
      required: false,
    },
  ] as const;

/** Descriptor for list_linkedin_relations tool input (Unipile GET /api/v1/users/relations). */
export const LIST_LINKEDIN_RELATIONS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'limit',
      type: 'number',
      description:
        'How many recently added connections to return (1–1000, default 25)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description:
        'Pagination cursor from a previous list_linkedin_relations response',
      required: false,
    },
    {
      key: 'filter',
      type: 'string',
      description: 'Optional name filter for connections',
      required: false,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID (optional; resolved from auth token if omitted)',
      required: false,
    },
  ] as const;

/** Descriptor for search_linkedin_parameters tool input. */
export const SEARCH_LINKEDIN_PARAMETERS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parameterType',
      type: 'string',
      description:
        'Facet type: LOCATION, REGION (Sales Nav geography), INDUSTRY, SALES_INDUSTRY, COMPANY, SCHOOL, JOB_TITLE, SKILL, LEAD_LISTS (Sales Nav people/lead lists), ACCOUNT_LISTS (Sales Nav company/account lists), SAVED_SEARCHES, RECENT_SEARCHES (aliases like locations, job-titles, lead-lists, account-lists also work)',
      required: true,
    },
    {
      key: 'keywords',
      type: 'string',
      description:
        'Keywords to filter parameters. Optional for LEAD_LISTS / ACCOUNT_LISTS / SAVED_SEARCHES / RECENT_SEARCHES (omit to return all lists for the connected account).',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of parameters to return',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_set tool input. */
export const GENERATE_LINKEDIN_QUERY_SET_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'rawRequirement',
      type: 'string',
      description: 'Raw natural language search requirement',
      required: true,
    },
    {
      key: 'category',
      type: 'string',
      description:
        'people (default) or companies: which search the returned searchParameters are for',
      required: false,
    },
    {
      key: 'provider',
      type: 'string',
      description:
        'unipile (default: the user’s LinkedIn account) or harvest (paid Sales Navigator search, no LinkedIn seat needed). harvest returns parameters for search_harvest_leads / search_harvest_accounts and ignores searchType.',
      required: false,
    },
    {
      key: 'searchType',
      type: 'string',
      description:
        'classic, sales_navigator or recruiter (people only). Optional: omitted, the account’s best seat. A seat the account lacks is rejected.',
      required: false,
    },
    {
      key: 'account_id',
      type: 'string',
      description:
        'LinkedIn Unipile account ID used to resolve facet ids (optional; resolved from auth token if omitted)',
      required: false,
    },
    {
      key: 'queryIpLocation',
      type: 'string',
      description: 'Optional IP location for context',
      required: false,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
    {
      key: 'verbose',
      type: 'boolean',
      description: 'Whether to include verbose output',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_agent1 tool input. */
export const GENERATE_LINKEDIN_QUERY_AGENT1_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'rawRequirement',
      type: 'string',
      description: 'Raw natural language search requirement',
      required: true,
    },
    {
      key: 'queryIpLocation',
      type: 'string',
      description: 'Optional IP location for context',
      required: false,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_agent2 tool input. */
export const GENERATE_LINKEDIN_QUERY_AGENT2_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedRequirement',
      type: 'object',
      description: 'Parsed requirement from Agent 1',
      required: true,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_agent3 tool input. */
export const GENERATE_LINKEDIN_QUERY_AGENT3_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedRequirement',
      type: 'object',
      description: 'Parsed requirement from Agent 1',
      required: true,
    },
    {
      key: 'masterLists',
      type: 'object',
      description: 'Master lists from Agent 2',
      required: true,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_agent4 tool input. */
export const GENERATE_LINKEDIN_QUERY_AGENT4_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'parsedRequirement',
      type: 'object',
      description: 'Parsed requirement from Agent 1',
      required: true,
    },
    {
      key: 'primaryQuery',
      type: 'object',
      description: 'Primary query from Agent 3',
      required: true,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
  ] as const;

/** Descriptor for generate_linkedin_query_batch tool input. */
export const GENERATE_LINKEDIN_QUERY_BATCH_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'requirements',
      type: 'object',
      description: 'Array of raw natural language requirements',
      required: true,
    },
    {
      key: 'parallel',
      type: 'boolean',
      description: 'Whether to process requirements in parallel',
      required: false,
    },
    {
      key: 'verbose',
      type: 'boolean',
      description: 'Whether to include verbose output',
      required: false,
    },
    {
      key: 'queryIpLocation',
      type: 'string',
      description: 'Optional IP location for context',
      required: false,
    },
    {
      key: 'model',
      type: 'string',
      description: 'Optional LLM model to use',
      required: false,
    },
    {
      key: 'temperature',
      type: 'number',
      description: 'Optional temperature for LLM',
      required: false,
    },
  ] as const;

/** Descriptor for check_contact_availability tool input. */
export const CHECK_CONTACT_AVAILABILITY_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for check_contact_availability_from_arxena tool input. */
export const CHECK_CONTACT_AVAILABILITY_FROM_ARXENA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for check_contact_availability_from_pdl tool input. */
// export const CHECK_CONTACT_AVAILABILITY_FROM_PDL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] = [
//   { key: 'linkedinUrl', type: 'string', description: 'Single LinkedIn profile URL', required: false },
//   { key: 'linkedinUrls', type: 'object', description: 'Array of LinkedIn profile URLs', required: false },
// ] as const;

/** Descriptor for check_contact_availability_from_contactout tool input. */
export const CHECK_CONTACT_AVAILABILITY_FROM_CONTACTOUT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for check_contact_availability_from_lusha tool input. */
export const CHECK_CONTACT_AVAILABILITY_FROM_LUSHA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for check_contact_availability_from_apollo tool input. */
export const CHECK_CONTACT_AVAILABILITY_FROM_APOLLO_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_contacts tool input. */
export const FETCH_CONTACTS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
    {
      key: 'wantEmail',
      type: 'boolean',
      description: 'Whether to fetch email addresses',
      required: false,
    },
    {
      key: 'wantPhone',
      type: 'boolean',
      description: 'Whether to fetch phone numbers',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_email / fetch_phone (flags fixed in the handler). */
export const FETCH_EMAIL_OR_PHONE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_contacts_from_arxena tool input. */
export const FETCH_CONTACTS_FROM_ARXENA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
    {
      key: 'wantEmail',
      type: 'boolean',
      description: 'Whether to fetch email addresses',
      required: false,
    },
    {
      key: 'wantPhone',
      type: 'boolean',
      description: 'Whether to fetch phone numbers',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_contacts_from_pdl tool input. */
// export const FETCH_CONTACTS_FROM_PDL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] = [
//   { key: 'linkedinUrl', type: 'string', description: 'Single LinkedIn profile URL', required: false },
//   { key: 'linkedinUrls', type: 'object', description: 'Array of LinkedIn profile URLs', required: false },
//   { key: 'wantEmail', type: 'boolean', description: 'Whether to fetch email addresses', required: false },
//   { key: 'wantPhone', type: 'boolean', description: 'Whether to fetch phone numbers', required: false },
// ] as const;

/** Descriptor for fetch_contacts_from_contactout tool input. */
export const FETCH_CONTACTS_FROM_CONTACTOUT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
    {
      key: 'wantEmail',
      type: 'boolean',
      description: 'Whether to fetch email addresses',
      required: false,
    },
    {
      key: 'wantPhone',
      type: 'boolean',
      description: 'Whether to fetch phone numbers',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_contacts_from_lusha tool input. */
export const FETCH_CONTACTS_FROM_LUSHA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
    {
      key: 'wantEmail',
      type: 'boolean',
      description: 'Whether to fetch email addresses',
      required: false,
    },
    {
      key: 'wantPhone',
      type: 'boolean',
      description: 'Whether to fetch phone numbers',
      required: false,
    },
  ] as const;

/** Descriptor for fetch_contacts_from_apollo tool input. */
export const FETCH_CONTACTS_FROM_APOLLO_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'linkedinUrl',
      type: 'string',
      description: 'Single LinkedIn profile URL',
      required: false,
    },
    {
      key: 'linkedinUrls',
      type: 'object',
      description: 'Array of LinkedIn profile URLs',
      required: false,
    },
    {
      key: 'wantEmail',
      type: 'boolean',
      description: 'Whether to fetch email addresses',
      required: false,
    },
    {
      key: 'wantPhone',
      type: 'boolean',
      description: 'Whether to fetch phone numbers',
      required: false,
    },
  ] as const;

/** Descriptor for get_contact_enrichment_job tool input. */
export const GET_CONTACT_ENRICHMENT_JOB_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'Project ID returned from bulk enrichment operations',
      required: true,
    },
  ] as const;

// ==================== Extension Bridge Tools ====================

/** Descriptor for resdex_download_cv tool input. */
export const RESDEX_DOWNLOAD_CV_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'contact_obj',
      type: 'object',
      description: 'Contact object with candidate information',
      required: true,
    },
    {
      key: 'url',
      type: 'string',
      description: 'Resdex candidate profile URL',
      required: true,
    },
    {
      key: 'useDirectDownload',
      type: 'boolean',
      description: 'Whether to use direct download method',
      required: false,
    },
    {
      key: 'fileName',
      type: 'string',
      description: 'Optional filename for the downloaded CV',
      required: false,
    },
  ] as const;

/** Descriptor for resdex_open_tabs tool input. */
export const RESDEX_OPEN_TABS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'urls',
      type: 'object',
      description: 'Array of Resdex candidate profile URLs to open',
      required: true,
    },
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
  ] as const;

/** Descriptor for resdex_fetch_and_send_profiles tool input. */
export const RESDEX_FETCH_AND_SEND_PROFILES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
  ] as const;

/** Descriptor for resdex_crawl tool input. */
export const RESDEX_CRAWL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
    {
      key: 'maxPages',
      type: 'number',
      description: 'Maximum number of pages to crawl',
      required: false,
    },
  ] as const;

/** Descriptor for hiring_naukri_crawl tool input. */
export const HIRING_NAUKRI_CRAWL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
    {
      key: 'maxPages',
      type: 'number',
      description: 'Maximum number of pages to crawl',
      required: false,
    },
  ] as const;

/** Descriptor for hiring_naukri_fetch_and_send_profiles tool input. */
export const HIRING_NAUKRI_FETCH_AND_SEND_PROFILES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
  ] as const;

/** Descriptor for rms_naukri_crawl tool input. */
export const RMS_NAUKRI_CRAWL_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
    {
      key: 'maxPages',
      type: 'number',
      description: 'Maximum number of pages to crawl',
      required: false,
    },
  ] as const;

/** Descriptor for rms_naukri_fetch_and_send_profiles tool input. */
export const RMS_NAUKRI_FETCH_AND_SEND_PROFILES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'current_table_id',
      type: 'string',
      description: 'Optional table ID for tracking',
      required: false,
    },
  ] as const;

/** Descriptor for naukri_update_contact tool input. */
export const NAUKRI_UPDATE_CONTACT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'contact_id',
      type: 'string',
      description: 'Contact ID in Arxena to update',
      required: true,
    },
    {
      key: 'candidate_url',
      type: 'string',
      description: 'Naukri candidate profile URL',
      required: false,
    },
  ] as const;

/** Descriptor for naukri_upload_profiles tool input. */
export const NAUKRI_UPLOAD_PROFILES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'profiles',
      type: 'object',
      description: 'Array of profile objects to upload',
      required: true,
    },
  ] as const;

/** Descriptor for linkedin_send_message tool input. */
export const LINKEDIN_SEND_MESSAGE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'message',
      type: 'string',
      description: 'Message content to send',
      required: true,
    },
    {
      key: 'name',
      type: 'string',
      description: 'Name of the contact',
      required: true,
    },
    {
      key: 'linkedin_url',
      type: 'string',
      description: 'LinkedIn profile URL of the contact',
      required: true,
    },
  ] as const;

/** Descriptor for linkedin_send_connection_request tool input. */
export const LINKEDIN_SEND_CONNECTION_REQUEST_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'message',
      type: 'string',
      description: 'Optional connection request message',
      required: false,
    },
    {
      key: 'name',
      type: 'string',
      description: 'Name of the contact',
      required: true,
    },
    {
      key: 'linkedin_url',
      type: 'string',
      description: 'LinkedIn profile URL of the contact',
      required: true,
    },
  ] as const;

/** Descriptor for linkedin_get_unread_messages tool input. */
export const LINKEDIN_GET_UNREAD_MESSAGES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [] as const;

/** Descriptor for linkedin_fetch_cookies tool input. */
export const LINKEDIN_FETCH_COOKIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [] as const;

/** Descriptor for whatsapp_send_message tool input. */
export const WHATSAPP_SEND_MESSAGE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'phoneNumber',
      type: 'string',
      description:
        'Phone number to send message to (format: country code + number, e.g., "+1234567890")',
      required: true,
    },
    {
      key: 'message',
      type: 'string',
      description: 'Message content to send',
      required: true,
    },
    {
      key: 'twentyMessageId',
      type: 'string',
      description: 'Optional message ID from Arxena for tracking',
      required: false,
    },
  ] as const;

/** Descriptor for whatsapp_send_attachment tool input. */
export const WHATSAPP_SEND_ATTACHMENT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'phoneNumber',
      type: 'string',
      description: 'Phone number to send attachment to',
      required: true,
    },
    {
      key: 'attachments',
      type: 'object',
      description: 'Array of attachment objects',
      required: true,
    },
    {
      key: 'caption',
      type: 'string',
      description: 'Optional caption for the attachment',
      required: false,
    },
  ] as const;

// ==================== Unipile controller tools (linkedin-unipile / whatsapp-unipile) ====================

export const UNIPILE_ACCOUNT_ID_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'accountId',
      type: 'string',
      description: 'Unipile account ID',
      required: true,
    },
  ] as const;

// Own-profile path uses accountId; agents often pass account_id from Connected Accounts.
export const LINKEDIN_UNIPILE_GET_OWN_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'accountId',
      type: 'string',
      description:
        'Unipile LinkedIn account ID (from Connected Accounts account_id). Also accepted as account_id.',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_CONNECT_CREDENTIALS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'credentialId',
      type: 'string',
      description:
        'Vault credential id from list_credentials. The password is decrypted server-side and never passed in chat.',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_CONNECT_COOKIE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'access_token',
      type: 'string',
      description: 'LinkedIn li_at cookie value',
      required: true,
    },
    {
      key: 'user_agent',
      type: 'string',
      description: 'Browser user-agent used with the cookie',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_EXTENSION_SYNC_COOKIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'li_at',
      type: 'string',
      description: 'LinkedIn li_at cookie',
      required: false,
    },
    {
      key: 'li_a',
      type: 'string',
      description: 'LinkedIn li_a cookie',
      required: false,
    },
    {
      key: 'user_agent',
      type: 'string',
      description: 'Browser user-agent',
      required: false,
    },
    {
      key: 'page_url',
      type: 'string',
      description: 'Current LinkedIn page URL',
      required: false,
    },
    {
      key: 'linkedin_profile_url',
      type: 'string',
      description: 'Canonical LinkedIn profile URL (/in/...)',
      required: false,
    },
    {
      key: 'client_ip',
      type: 'string',
      description: 'Public IPv4 resolved by the Chrome extension',
      required: false,
    },
    {
      key: 'client_country',
      type: 'string',
      description: 'ISO 3166-1 alpha-2 country from extension ipinfo lookup',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_PERSIST_COOKIES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'li_at',
      type: 'string',
      description: 'LinkedIn li_at cookie',
      required: false,
    },
    {
      key: 'li_a',
      type: 'string',
      description: 'LinkedIn li_a cookie',
      required: false,
    },
    {
      key: 'user_agent',
      type: 'string',
      description: 'Browser user-agent',
      required: false,
    },
    {
      key: 'page_url',
      type: 'string',
      description: 'Current LinkedIn page URL',
      required: false,
    },
    {
      key: 'linkedin_profile_url',
      type: 'string',
      description: 'Canonical LinkedIn profile URL (/in/...)',
      required: false,
    },
    {
      key: 'client_ip',
      type: 'string',
      description: 'Public IPv4 resolved by the Chrome extension',
      required: false,
    },
    {
      key: 'client_country',
      type: 'string',
      description: 'ISO 3166-1 alpha-2 country from extension ipinfo lookup',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_RECONNECT_FROM_STORED_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'user_agent',
      type: 'string',
      description: 'Optional browser user-agent override',
      required: false,
    },
    {
      key: 'client_ip',
      type: 'string',
      description: 'Public IPv4 when stored linkedinIp is missing',
      required: false,
    },
    {
      key: 'client_country',
      type: 'string',
      description:
        'ISO 3166-1 alpha-2 country when stored linkedinCountry is missing',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_VALIDATE_SESSION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'user_agent',
      type: 'string',
      description: 'Optional browser user-agent override',
      required: false,
    },
    {
      key: 'client_ip',
      type: 'string',
      description: 'Public IPv4 when stored linkedinIp is missing',
      required: false,
    },
    {
      key: 'client_country',
      type: 'string',
      description:
        'ISO 3166-1 alpha-2 country when stored linkedinCountry is missing',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_UPDATE_MEMBER_ACCOUNT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'accountId',
      type: 'string',
      description: 'LinkedIn Unipile account ID to bind to workspace member',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_ORG_CHART_ENSURE_ACCOUNT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'success_redirect_url',
      type: 'string',
      description: 'Redirect URL after successful hosted auth',
      required: false,
    },
    {
      key: 'failure_redirect_url',
      type: 'string',
      description: 'Redirect URL after failed hosted auth',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_HOSTED_AUTH_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'type',
      type: 'string',
      description: 'create or reconnect',
      required: false,
    },
    {
      key: 'providers',
      type: 'object',
      description: 'Provider list or "*"',
      required: false,
    },
    {
      key: 'expiresOn',
      type: 'string',
      description: 'ISO expiry for hosted link',
      required: false,
    },
    {
      key: 'success_redirect_url',
      type: 'string',
      description: 'Success redirect URL',
      required: false,
    },
    {
      key: 'failure_redirect_url',
      type: 'string',
      description: 'Failure redirect URL',
      required: false,
    },
    {
      key: 'notify_url',
      type: 'string',
      description: 'Webhook notify URL',
      required: false,
    },
    {
      key: 'name',
      type: 'string',
      description: 'Internal user label for Unipile',
      required: false,
    },
    {
      key: 'reconnect_account',
      type: 'string',
      description: 'Account ID when reconnecting',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_CHECKPOINT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'Unipile account ID awaiting checkpoint',
      required: true,
    },
    {
      key: 'provider',
      type: 'string',
      description: 'Must be LINKEDIN',
      required: true,
    },
    {
      key: 'code',
      type: 'string',
      description: '2FA/OTP verification code',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_GET_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'identifier',
      type: 'string',
      description:
        'LinkedIn public slug (/in/username) or provider_id. For Sales Navigator chats, first fetch classic by slug, then refetch with classic provider_id and linkedin_api=sales_navigator to get the SN provider_id.',
      required: true,
    },
    {
      key: 'linkedin_sections',
      type: 'object',
      description: 'Optional LinkedIn profile sections to fetch',
      required: false,
    },
    {
      key: 'linkedin_api',
      type: 'string',
      description:
        'Optional LinkedIn product API: sales_navigator or recruiter. Omit for classic. Required to resolve Sales Navigator provider_id used by attendee chat listing.',
      required: false,
    },
    {
      key: 'notify',
      type: 'boolean',
      description: 'Whether to notify on profile view',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_LIST_CHATS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Max chats to return (1-250, default Unipile limit)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor from a previous response',
      required: false,
    },
    {
      key: 'unread',
      type: 'boolean',
      description: 'Filter to unread-only or read-only chats',
      required: false,
    },
    {
      key: 'before',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive upper bound',
      required: false,
    },
    {
      key: 'after',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive lower bound',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_LIST_ATTENDEE_CHATS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'attendee_id',
      type: 'string',
      description:
        'Unipile attendee id or LinkedIn provider_id. For Sales Navigator inbox chats, pass the sales_navigator provider_id from linkedin_unipile_get_profile with linkedin_api=sales_navigator.',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Max chats to return (1-250)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor from a previous response',
      required: false,
    },
    {
      key: 'before',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive upper bound',
      required: false,
    },
    {
      key: 'after',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive lower bound',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_LIST_CHAT_MESSAGES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'chat_id',
      type: 'string',
      description:
        'Unipile chat id from linkedin_unipile_list_chats or linkedin_unipile_list_attendee_chats',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Max messages to return (1-250)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor from a previous response',
      required: false,
    },
    {
      key: 'before',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive upper bound',
      required: false,
    },
    {
      key: 'after',
      type: 'string',
      description: 'ISO 8601 UTC datetime exclusive lower bound',
      required: false,
    },
    {
      key: 'sender_id',
      type: 'string',
      description: 'Optional filter by sender id',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_GET_PROFILE_OVERVIEW_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'identifier',
      type: 'string',
      description: 'LinkedIn public slug (e.g. "arpande") or provider_id',
      required: true,
    },
    {
      key: 'posts_limit',
      type: 'number',
      description: 'Number of recent posts to fetch (default 10, max 100)',
      required: false,
    },
    {
      key: 'include_recruiting_activity',
      type: 'boolean',
      description:
        'Fetch recruiting_activity profile section (requires LinkedIn Recruiter subscription)',
      required: false,
    },
    {
      key: 'linkedin_sections',
      type: 'object',
      description:
        'Additional profile sections to fetch (e.g. ["experience","skills"])',
      required: false,
    },
    {
      key: 'notify',
      type: 'boolean',
      description: 'Whether to notify the profile owner of the view',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_GET_USER_POSTS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'identifier',
      type: 'string',
      description:
        'LinkedIn provider_id of the user (e.g. ACoAAASFnFQBOtdZfH_3bd-W2StePCg1aZFPp2g)',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Number of posts to return (1-100, default 20)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor from a previous response',
      required: false,
    },
    {
      key: 'is_company',
      type: 'boolean',
      description:
        'Set to true to fetch company posts instead of personal posts',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_GET_USER_COMMENTS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'identifier',
      type: 'string',
      description:
        'LinkedIn user id / provider_id, or `me` for the connected account owner',
      required: true,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Number of comments to return (1-100, default 20)',
      required: false,
    },
    {
      key: 'cursor',
      type: 'string',
      description: 'Pagination cursor from a previous response',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_SEND_MESSAGE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'attendees_ids',
      type: 'object',
      description: 'Recipient provider IDs',
      required: true,
    },
    {
      key: 'text',
      type: 'string',
      description: 'Message body',
      required: true,
    },
    {
      key: 'subject',
      type: 'string',
      description: 'Optional message subject (e.g. InMail)',
      required: false,
    },
    {
      key: 'options',
      type: 'object',
      description:
        'LinkedIn API options (classic/recruiter/sales_navigator, inmail)',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_SEND_INVITATION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'provider_id',
      type: 'string',
      description: 'LinkedIn provider ID of the invitee',
      required: true,
    },
    {
      key: 'message',
      type: 'string',
      description: 'Connection request note',
      required: true,
    },
  ] as const;

export const LINKEDIN_UNIPILE_VISIT_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'identifier',
      type: 'string',
      description: 'LinkedIn public slug or provider_id to visit',
      required: true,
    },
    {
      key: 'notify',
      type: 'boolean',
      description: 'Notify the viewee (default true)',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_FOLLOW_PROFILE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'provider_id',
      type: 'string',
      description: 'LinkedIn private provider_id (ACo…). Prefer when known.',
      required: false,
    },
    {
      key: 'identifier',
      type: 'string',
      description:
        'Public slug or URL — resolved to provider_id when provider_id is omitted',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_POST_REACTION_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'post_id',
      type: 'string',
      description:
        'Post social_id from FETCH_LINKEDIN_ACTIVITY / get_user_posts',
      required: true,
    },
    {
      key: 'reaction_type',
      type: 'string',
      description:
        'like | celebrate | support | love | insightful | funny (default like)',
      required: false,
    },
    {
      key: 'comment_id',
      type: 'string',
      description: 'Optional comment id to react to instead of the post',
      required: false,
    },
    {
      key: 'as_organization',
      type: 'string',
      description:
        'Optional LinkedIn organization id to react as a company page',
      required: false,
    },
  ] as const;

export const LINKEDIN_UNIPILE_SEND_VOICE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'account_id',
      type: 'string',
      description: 'LinkedIn Unipile account ID',
      required: true,
    },
    {
      key: 'attendees_ids',
      type: 'object',
      description: 'Recipient provider IDs',
      required: true,
    },
    {
      key: 'text',
      type: 'string',
      description: 'Optional caption (may be empty)',
      required: false,
    },
    {
      key: 'voice_message',
      type: 'object',
      description: 'Audio payload for voice_message (.m4a preferred)',
      required: true,
    },
  ] as const;

export const WHATSAPP_UNIPILE_UPDATE_MEMBER_ACCOUNT_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'accountId',
      type: 'string',
      description: 'WhatsApp Unipile account ID to bind to workspace member',
      required: true,
    },
  ] as const;

// ==================== Candidate Tools ====================

/** Descriptor for list_candidates_for_project tool input. */
export const LIST_CANDIDATES_FOR_JOB_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'The job ID to list candidates for',
      required: true,
    },
    {
      key: 'status',
      type: 'string',
      description:
        'Optional status filter (e.g. SCREENING, INTERESTED, NOT_INTERESTED, NOT_FIT, CV_SENT, CV_RECEIVED, RECRUITER_INTERVIEW, CLIENT_INTERVIEW, NEGOTIATION)',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum number of candidates to return (default: 50)',
      required: false,
    },
  ] as const;

/** Descriptor for find_candidate tool input. */
export const FIND_CANDIDATE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'name',
      type: 'string',
      description: 'Partial or full name to search for',
      required: false,
    },
    {
      key: 'email',
      type: 'string',
      description: 'Email address to search for (exact match)',
      required: false,
    },
    {
      key: 'phone',
      type: 'string',
      description: 'Phone number to search for (partial match)',
      required: false,
    },
    {
      key: 'limit',
      type: 'number',
      description: 'Maximum results (default: 20)',
      required: false,
    },
  ] as const;

/** Descriptor for get_candidate_details tool input. */
export const GET_CANDIDATE_DETAILS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID to fetch details for',
      required: true,
    },
  ] as const;

/** Descriptor for create_candidate tool input. */
export const CREATE_CANDIDATE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'projectId',
      type: 'string',
      description: 'The job ID to link this candidate to',
      required: true,
    },
    {
      key: 'name',
      type: 'string',
      description: 'Full name of the candidate (e.g. "John Smith")',
      required: true,
    },
    {
      key: 'phoneNumber',
      type: 'string',
      description: 'Phone number with country code (e.g. "+919876543210")',
      required: false,
    },
    {
      key: 'email',
      type: 'string',
      description: 'Email address',
      required: false,
    },
    {
      key: 'status',
      type: 'string',
      description:
        'Initial status (default: SCREENING). Options: SCREENING, INTERESTED, NOT_INTERESTED, NOT_FIT, CV_SENT, CV_RECEIVED, RECRUITER_INTERVIEW, CLIENT_INTERVIEW, NEGOTIATION',
      required: false,
    },
    {
      key: 'source',
      type: 'string',
      description:
        'Source of the candidate (e.g. "LinkedIn", "Referral", "Portal")',
      required: false,
    },
    {
      key: 'remarks',
      type: 'string',
      description: 'Initial notes about the candidate',
      required: false,
    },
  ] as const;

/** Descriptor for update_candidate_status tool input. */
export const UPDATE_CANDIDATE_STATUS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID to update',
      required: true,
    },
    {
      key: 'status',
      type: 'string',
      description:
        'New status value. One of: SCREENING, INTERESTED, NOT_INTERESTED, NOT_FIT, CV_SENT, CV_RECEIVED, RECRUITER_INTERVIEW, CLIENT_INTERVIEW, NEGOTIATION',
      required: true,
    },
  ] as const;

/** Descriptor for update_candidate_phone tool input. */
export const UPDATE_CANDIDATE_PHONE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID whose phone number to update',
      required: true,
    },
    {
      key: 'phoneNumber',
      type: 'string',
      description: 'New phone number with country code (e.g. "+919876543210")',
      required: true,
    },
    {
      key: 'countryCode',
      type: 'string',
      description: 'Country code (default: "+91")',
      required: false,
    },
  ] as const;

/** Descriptor for update_candidate_salary tool input. */
export const UPDATE_CANDIDATE_SALARY_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID to update',
      required: true,
    },
    {
      key: 'fieldName',
      type: 'string',
      description:
        'The custom field name (e.g. "currentSalary", "expectedSalary", "ctc")',
      required: true,
    },
    {
      key: 'value',
      type: 'string',
      description: 'The new value for the field',
      required: true,
    },
  ] as const;

/** Descriptor for update_candidate_remarks tool input. */
export const UPDATE_CANDIDATE_REMARKS_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'candidateId',
      type: 'string',
      description: 'The candidate ID to update',
      required: true,
    },
    {
      key: 'remarks',
      type: 'string',
      description: 'New remarks or notes for the candidate',
      required: true,
    },
  ] as const;

/** Descriptor for refresh_table_data tool input. */
export const REFRESH_TABLE_DATA_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'recruiterId',
      type: 'string',
      description: 'Recruiter workspace member ID (optional)',
      required: false,
    },
  ] as const;

/** Descriptor for list_whatsapp_templates tool input. */
export const LIST_WHATSAPP_TEMPLATES_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [] as const;

/** Descriptor for select_whatsapp_template tool input. */
export const SELECT_WHATSAPP_TEMPLATE_INPUT_DESCRIPTOR: readonly McpInputFieldDescriptor[] =
  [
    {
      key: 'purpose',
      type: 'string',
      description:
        'Why a template is needed: reengagement (24h window closed), first_contact, video_interview, meeting_scheduling, rejection, follow_up',
      required: true,
    },
    {
      key: 'failedMessage',
      type: 'string',
      description: 'The message that could not be sent, so intent is preserved',
      required: false,
    },
    {
      key: 'candidateFirstName',
      type: 'string',
      description: 'Candidate first name',
      required: false,
    },
    {
      key: 'jobPositionName',
      type: 'string',
      description: 'Role being discussed',
      required: false,
    },
    {
      key: 'companyName',
      type: 'string',
      description: 'Hiring company name',
      required: false,
    },
    {
      key: 'jobLocation',
      type: 'string',
      description: 'Job location',
      required: false,
    },
    {
      key: 'candidateSource',
      type: 'string',
      description: 'Where the candidate was sourced from',
      required: false,
    },
  ] as const;
