import {
  OUTREACH_FETCH_COMPANY_DETAILS_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_LINKEDIN_MESSAGES_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_LINKEDIN_PROFILE_LOGIC_FUNCTION_NAME,
  OUTREACH_VISIT_LINKEDIN_PROFILE_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_COMPANIES_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_CRUNCHBASE_COMPANIES_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_JOBS_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_PEOPLE_FOR_COMPANY_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_PEOPLE_LOGIC_FUNCTION_NAME,
  OUTREACH_SEARCH_POSTS_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_USER_COMMENTS_LOGIC_FUNCTION_NAME,
  OUTREACH_UPLOAD_PROFILES_TO_CRM_LOGIC_FUNCTION_NAME,
  OUTREACH_UPSERT_COMPANIES_LOGIC_FUNCTION_NAME,
  OUTREACH_ENRICH_CONTACT_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_EMAIL_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_PHONE_LOGIC_FUNCTION_NAME,
  OUTREACH_GET_PROJECT_ATTACHMENTS_LOGIC_FUNCTION_NAME,
  OUTREACH_NOTIFY_MEMBER_SYSTEM_EMAIL_LOGIC_FUNCTION_NAME,
  OUTREACH_RENDER_DRAFT_TEMPLATE_LOGIC_FUNCTION_NAME,
  OUTREACH_CREATE_REFERRAL_CANDIDATE_LOGIC_FUNCTION_NAME,
  OUTREACH_GET_CALENDAR_AVAILABILITY_LOGIC_FUNCTION_NAME,
  OUTREACH_DETECT_FAKE_PROFILES_LOGIC_FUNCTION_NAME,
  OUTREACH_FILTER_PROFILES_LOGIC_FUNCTION_NAME,
  OUTREACH_VALIDATE_INBOUND_SIGNALS_LOGIC_FUNCTION_NAME,
  OUTREACH_SELECT_WORKSPACE_MEMBER_LOGIC_FUNCTION_NAME,
  OUTREACH_PLAN_LOCAL_BUSINESS_CITY_COVERAGE_LOGIC_FUNCTION_NAME,
  OUTREACH_FETCH_AND_UPSERT_LOCAL_BUSINESSES_LOGIC_FUNCTION_NAME,
  OUTREACH_CLASSIFY_AND_UPSERT_LOCAL_PLACES_LOGIC_FUNCTION_NAME,
  OUTREACH_SEND_WAVE_ADMISSION_LOGIC_FUNCTION_NAME,
  OUTREACH_COMPANY_DEDUPE_LOGIC_FUNCTION_NAME,
} from 'src/engine/core-modules/outreach-command/constants/outreach-logic-function-names.const';

const SEARCH_PEOPLE_FOR_COMPANY_HANDLER = `// Native GTM action: SearchPeopleForCompanyService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  companyId: string;
  projectId?: string;
  jobTitle?: string;
  limit?: number;
}) => {
  return params;
};
`;

const FETCH_LINKEDIN_PROFILE_HANDLER = `// Native GTM action: FetchLinkedinProfileService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  linkedinUrl?: string;
  linkedinProfileId?: string;
  candidateId?: string;
}) => {
  return params;
};
`;

const VISIT_LINKEDIN_PROFILE_HANDLER = `// Native GTM action: VisitLinkedinProfileService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  linkedinUrl?: string;
  linkedinProfileId?: string;
  candidateId?: string;
}) => {
  return params;
};
`;

const SEARCH_PEOPLE_HANDLER = `// Native GTM action: SearchPeopleService (People API, search only).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  naturalLanguage?: string;
  searchUrl?: string;
  companyName?: string;
  website?: string;
  companyId?: string;
  jobTitle?: string;
  locations?: string[];
  country?: string;
  limit?: number;
}) => {
  return params;
};
`;

const SEARCH_COMPANIES_HANDLER = `// Native GTM action: SearchCompaniesService (Company API).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  query?: string;
  keywords?: string;
  companyName?: string;
  website?: string;
  industry?: string;
  location?: string;
  url?: string;
  projectId?: string;
  limit?: number;
}) => {
  return params;
};
`;

const SEARCH_CRUNCHBASE_COMPANIES_HANDLER = `// Native GTM action: SearchCrunchbaseCompaniesService (Apify).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  searchUrl?: string;
  cookie?: unknown;
  workspaceMemberId?: string;
  cursor?: string;
  minDelay?: number;
  maxDelay?: number;
  projectId?: string;
  limit?: number;
}) => {
  return params;
};
`;

const SEARCH_JOBS_HANDLER = `// Native GTM action: SearchJobsService (Jobs API).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  keywords?: string;
  location?: string;
  company?: string;
  datePosted?: number;
  dataSource?: string;
  accountId?: string;
  limit?: number;
}) => {
  return params;
};
`;

const SEARCH_POSTS_HANDLER = `// Native GTM action: SearchPostsService (Posts API).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  keywords?: string;
  sortBy?: string;
  datePosted?: string;
  contentType?: string;
  dataSource?: string;
  accountId?: string;
  limit?: number;
}) => {
  return params;
};
`;

const FETCH_USER_COMMENTS_HANDLER = `// Native GTM action: FetchUserCommentsService (Unipile List User Comments).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  linkedinUrl?: string;
  linkedinProfileId?: string;
  candidateId?: string;
  userId?: string;
  accountId?: string;
  limit?: number;
  cursor?: string;
}) => {
  return params;
};
`;

const FETCH_LINKEDIN_MESSAGES_HANDLER = `// Native GTM action: FetchLinkedinMessagesService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  linkedinUrl?: string;
  linkedinProfileId?: string;
  candidateId?: string;
  limit?: number;
  linkedinApi?: 'classic' | 'sales_navigator' | 'recruiter';
  forceRefresh?: boolean;
}) => {
  return params;
};
`;

const UPLOAD_PROFILES_HANDLER = `// Native GTM action: UploadProfilesToCrmService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  projectId: string;
  companyId?: string;
  people?: Array<Record<string, unknown>>;
  candidates?: Array<Record<string, unknown>>;
  candidateId?: string;
  linkedinUrl?: string;
  limit?: number;
}) => {
  return params;
};
`;

const FETCH_COMPANY_DETAILS_HANDLER = `// Native GTM action: FetchCompanyDetailsService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  companyName?: string;
  website?: string;
  linkedinUrl?: string;
  workspaceMemberId?: string;
  accountId?: string;
}) => {
  return params;
};
`;

const UPSERT_COMPANIES_HANDLER = `// Native GTM action: UpsertCompaniesService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  projectId: string;
  companies?: Array<Record<string, unknown>>;
  limit?: number;
}) => {
  return params;
};
`;

const ENRICH_CONTACT_HANDLER = `// Native GTM action: EnrichContactService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  candidateId?: string;
  linkedinUrl?: string;
  wantEmail?: boolean;
  wantPhone?: boolean;
}) => {
  return params;
};
`;

const FETCH_EMAIL_HANDLER = ENRICH_CONTACT_HANDLER;
const FETCH_PHONE_HANDLER = ENRICH_CONTACT_HANDLER;

const GET_CALENDAR_AVAILABILITY_HANDLER = `// Native GTM action: GetCalendarAvailabilityService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  days?: number;
  slotMinutes?: number;
}) => {
  return params;
};
`;

const DETECT_FAKE_PROFILES_HANDLER = `// Native GTM action: OutreachFakeProfileDetectorService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  profile?: Record<string, unknown>;
  snapshot?: Record<string, unknown>;
  profiles?: Array<Record<string, unknown>>;
  modelId?: string;
}) => {
  return params;
};
`;

const FILTER_PROFILES_HANDLER = `// Native GTM action: OutreachFilterProfilesService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  profiles?: Array<Record<string, unknown>>;
  prompt?: string;
  modelId?: string;
  onlyOnePersonPerCompany?: boolean;
}) => {
  return params;
};
`;

const SELECT_WORKSPACE_MEMBER_HANDLER = `// Native GTM action: OutreachMemberAssignmentService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: { candidateId?: string }) => {
  return params;
};
`;

const VALIDATE_INBOUND_SIGNALS_HANDLER = `// Native GTM action: validateOutreachInboundSignals.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  transcript?: string;
  slots?: Array<{ startsAt?: string; endsAt?: string }>;
  lastInboundChannel?: string;
  preferredChannel?: string;
  acceptedSlotIndex?: number;
  requestedChannelSwitch?: string;
  prospectEmail?: string;
  referralName?: string;
  referralEmail?: string;
  referralPhone?: string;
  prospectPhone?: string;
  sendWhatsappReply?: boolean;
  shouldNotRespond?: boolean;
  personPrimaryPhone?: string;
  personPrimaryEmail?: string;
  requestedStartsAt?: string;
  followUpAt?: string;
  nowIso?: string;
}) => {
  return params;
};
`;

const GET_PROJECT_ATTACHMENTS_HANDLER = `// Native GTM action: GetProjectAttachmentsService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  projectId?: string;
  fileName?: string;
}) => {
  return params;
};
`;

const NOTIFY_MEMBER_SYSTEM_EMAIL_HANDLER = `// Native GTM action: NotifyMemberSystemEmailService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: Record<string, string>) => {
  return params;
};
`;

const RENDER_DRAFT_TEMPLATE_HANDLER = `// Native GTM action: OutreachDraftTemplateService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: Record<string, string>) => {
  return params;
};
`;

const CREATE_REFERRAL_CANDIDATE_HANDLER = `// Native GTM action: CreateReferralCandidateService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: Record<string, string>) => {
  return params;
};
`;

const PLAN_LOCAL_BUSINESS_CITY_COVERAGE_HANDLER = `// Native GTM action: PlanLocalBusinessCityCoverageService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  city?: string;
  keywords?: string[] | string;
  gridSpacingDeg?: number;
  zoom_level?: number;
  country?: string;
  minLat?: number;
  maxLat?: number;
  minLng?: number;
  maxLng?: number;
  sample?: boolean;
  expectedHitsPerCell?: number;
}) => {
  return params;
};
`;

const FETCH_AND_UPSERT_LOCAL_BUSINESSES_HANDLER = `// Native GTM action: FetchAndUpsertLocalBusinessesService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  cells?: Array<{ lat: number; lng: number }>;
  keywords?: string[] | string;
  zoom_level?: number;
  country?: string;
  maxRecords?: number;
  projectId?: string;
}) => {
  return params;
};
`;

const CLASSIFY_AND_UPSERT_LOCAL_PLACES_HANDLER = `// Native GTM action: ClassifyAndUpsertLocalPlacesService (gpt-6-luna per company name).
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  places?: unknown[];
  placesFilePath?: string;
  projectId?: string;
  minOutlets?: number;
  modelId?: string;
  maxCompanies?: number;
}) => {
  return params;
};
`;

const SEND_WAVE_ADMISSION_HANDLER = `// Native GTM action: OutreachSendWaveAdmissionService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  workspaceMemberId?: string;
  candidateId?: string;
}) => {
  return params;
};
`;

const COMPANY_DEDUPE_HANDLER = `// Native GTM action: OutreachCompanyDedupeService.
// Workflow/Test/executeOneLogicFunction run the server executor, not this sandbox.
export const main = async (params: {
  candidateId?: string;
  companyName?: string;
}) => {
  return params;
};
`;

const NATIVE_HANDLERS: Record<string, string> = {
  [OUTREACH_SEARCH_PEOPLE_FOR_COMPANY_LOGIC_FUNCTION_NAME]:
    SEARCH_PEOPLE_FOR_COMPANY_HANDLER,
  [OUTREACH_FETCH_LINKEDIN_PROFILE_LOGIC_FUNCTION_NAME]:
    FETCH_LINKEDIN_PROFILE_HANDLER,
  [OUTREACH_VISIT_LINKEDIN_PROFILE_LOGIC_FUNCTION_NAME]:
    VISIT_LINKEDIN_PROFILE_HANDLER,
  [OUTREACH_SEARCH_PEOPLE_LOGIC_FUNCTION_NAME]: SEARCH_PEOPLE_HANDLER,
  [OUTREACH_SEARCH_COMPANIES_LOGIC_FUNCTION_NAME]: SEARCH_COMPANIES_HANDLER,
  [OUTREACH_SEARCH_CRUNCHBASE_COMPANIES_LOGIC_FUNCTION_NAME]:
    SEARCH_CRUNCHBASE_COMPANIES_HANDLER,
  [OUTREACH_SEARCH_JOBS_LOGIC_FUNCTION_NAME]: SEARCH_JOBS_HANDLER,
  [OUTREACH_SEARCH_POSTS_LOGIC_FUNCTION_NAME]: SEARCH_POSTS_HANDLER,
  [OUTREACH_FETCH_USER_COMMENTS_LOGIC_FUNCTION_NAME]:
    FETCH_USER_COMMENTS_HANDLER,
  [OUTREACH_FETCH_LINKEDIN_MESSAGES_LOGIC_FUNCTION_NAME]:
    FETCH_LINKEDIN_MESSAGES_HANDLER,
  [OUTREACH_FETCH_COMPANY_DETAILS_LOGIC_FUNCTION_NAME]:
    FETCH_COMPANY_DETAILS_HANDLER,
  [OUTREACH_UPLOAD_PROFILES_TO_CRM_LOGIC_FUNCTION_NAME]: UPLOAD_PROFILES_HANDLER,
  [OUTREACH_UPSERT_COMPANIES_LOGIC_FUNCTION_NAME]: UPSERT_COMPANIES_HANDLER,
  [OUTREACH_ENRICH_CONTACT_LOGIC_FUNCTION_NAME]: ENRICH_CONTACT_HANDLER,
  [OUTREACH_FETCH_EMAIL_LOGIC_FUNCTION_NAME]: FETCH_EMAIL_HANDLER,
  [OUTREACH_FETCH_PHONE_LOGIC_FUNCTION_NAME]: FETCH_PHONE_HANDLER,
  [OUTREACH_GET_PROJECT_ATTACHMENTS_LOGIC_FUNCTION_NAME]:
    GET_PROJECT_ATTACHMENTS_HANDLER,
  [OUTREACH_NOTIFY_MEMBER_SYSTEM_EMAIL_LOGIC_FUNCTION_NAME]:
    NOTIFY_MEMBER_SYSTEM_EMAIL_HANDLER,
  [OUTREACH_RENDER_DRAFT_TEMPLATE_LOGIC_FUNCTION_NAME]: RENDER_DRAFT_TEMPLATE_HANDLER,
  [OUTREACH_CREATE_REFERRAL_CANDIDATE_LOGIC_FUNCTION_NAME]:
    CREATE_REFERRAL_CANDIDATE_HANDLER,
  [OUTREACH_GET_CALENDAR_AVAILABILITY_LOGIC_FUNCTION_NAME]:
    GET_CALENDAR_AVAILABILITY_HANDLER,
  [OUTREACH_DETECT_FAKE_PROFILES_LOGIC_FUNCTION_NAME]:
    DETECT_FAKE_PROFILES_HANDLER,
  [OUTREACH_FILTER_PROFILES_LOGIC_FUNCTION_NAME]: FILTER_PROFILES_HANDLER,
  [OUTREACH_VALIDATE_INBOUND_SIGNALS_LOGIC_FUNCTION_NAME]:
    VALIDATE_INBOUND_SIGNALS_HANDLER,
  [OUTREACH_SELECT_WORKSPACE_MEMBER_LOGIC_FUNCTION_NAME]:
    SELECT_WORKSPACE_MEMBER_HANDLER,
  [OUTREACH_PLAN_LOCAL_BUSINESS_CITY_COVERAGE_LOGIC_FUNCTION_NAME]:
    PLAN_LOCAL_BUSINESS_CITY_COVERAGE_HANDLER,
  [OUTREACH_FETCH_AND_UPSERT_LOCAL_BUSINESSES_LOGIC_FUNCTION_NAME]:
    FETCH_AND_UPSERT_LOCAL_BUSINESSES_HANDLER,
  [OUTREACH_CLASSIFY_AND_UPSERT_LOCAL_PLACES_LOGIC_FUNCTION_NAME]:
    CLASSIFY_AND_UPSERT_LOCAL_PLACES_HANDLER,
  [OUTREACH_SEND_WAVE_ADMISSION_LOGIC_FUNCTION_NAME]:
    SEND_WAVE_ADMISSION_HANDLER,
  [OUTREACH_COMPANY_DEDUPE_LOGIC_FUNCTION_NAME]: COMPANY_DEDUPE_HANDLER,
};

export const getOutreachNativeLogicFunctionHandler = (name: string): string => {
  const handler = NATIVE_HANDLERS[name];

  if (!handler) {
    throw new Error(`No native handler source for logic function ${name}`);
  }

  return handler;
};
