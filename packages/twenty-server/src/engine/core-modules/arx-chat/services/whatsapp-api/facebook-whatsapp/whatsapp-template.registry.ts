// Meta templates are the only way to message a candidate after the 24h window
// closes, so the set of templates we can send has to be data rather than a
// switch statement: the re-engagement path picks one at runtime, and a new
// template must be sendable without a code change to the sender.
//
// A template is described by what it is for and the ordered body parameters it
// expects. The sender fills those parameters from a context object, so the
// registry never holds candidate data.

// Every value a template body can reference. The sender builds this once per
// send; a registry entry names the keys it needs, in order.
export type WhatsappTemplateContext = {
  candidateFirstName: string;
  recruiterName: string;
  recruiterFirstName: string;
  recruiterJobTitle: string;
  recruiterCompanyName: string;
  recruiterCompanyDescription: string;
  jobPositionName: string;
  jobLocation: string;
  jobCode: string;
  companyName: string;
  descriptionOneliner: string;
  candidateSource: string;
  videoInterviewLink: string;
  discussionDate: string;
  nextStep: string;
  availableDate: string;
};

export type WhatsappTemplateParamKey = keyof WhatsappTemplateContext;

// A parameter is a context key plus an optional transform. The transform exists
// because a few legacy templates expect a decorated value ("a Senior Engineer",
// "Naukri") rather than the raw field.
export type WhatsappTemplateParam = {
  key: WhatsappTemplateParamKey;
  // Applied to the resolved value before it is sent
  transform?: (value: string, context: WhatsappTemplateContext) => string;
  // Sent when the resolved value is empty; Meta rejects an empty parameter
  fallback?: string;
};

export type WhatsappTemplatePurpose =
  // First contact with a candidate who has not replied yet
  | 'first_contact'
  // Re-open a conversation whose 24h window has closed
  | 'reengagement'
  // Share the video interview link
  | 'video_interview'
  // Offer or confirm interview slots
  | 'meeting_scheduling'
  // Politely close the conversation
  | 'rejection'
  // Nudge a candidate who went quiet mid-conversation
  | 'follow_up';

export type WhatsappTemplateRegistryEntry = {
  name: string;
  purpose: WhatsappTemplatePurpose;
  // Shown to the LLM selector and to a recruiter choosing manually
  description: string;
  // When this template is the right choice, in the selector's words
  whenToUse: string;
  // Ordered body parameters, matching the template's {{1}}..{{n}}
  params: WhatsappTemplateParam[];
};

const HIRING_SOURCE_LABELS: Record<string, string> = {
  hiring_naukri: 'Naukri',
  resdex_naukri: 'Naukri',
  hiring_resdex: 'Naukri',
  linkedin_premium: 'LinkedIn',
  apna: 'Apna',
};

// The legacy templates send "a <job title>"; keep that so existing approved
// copy still reads correctly.
const withArticle = (value: string): string =>
  value.trim().length === 0 ? ' ' : `a ${value.trim()}`;

const asHiringSource = (value: string): string =>
  HIRING_SOURCE_LABELS[value.trim()] ?? value.trim();

const SPACE = ' ';

export const WHATSAPP_TEMPLATE_REGISTRY: WhatsappTemplateRegistryEntry[] = [
  {
    name: 'application03',
    purpose: 'first_contact',
    description:
      'Introduces the recruiter and the role to a candidate who has not replied yet.',
    whenToUse:
      'The candidate has never replied, or the conversation needs to restart with a full introduction of the recruiter and the role.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'recruiterName', fallback: SPACE },
      { key: 'recruiterJobTitle', fallback: SPACE },
      { key: 'recruiterCompanyName', fallback: SPACE },
      { key: 'recruiterCompanyDescription', fallback: SPACE },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'descriptionOneliner', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
    ],
  },
  {
    name: 'application03_any_source_passive_chat_any',
    purpose: 'reengagement',
    description:
      'Re-opens a conversation with the recruiter, role and hiring source, for a candidate sourced from any channel.',
    whenToUse:
      'The 24h window closed and the candidate came from a job board or LinkedIn. This is the default re-engagement template.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'recruiterName', fallback: SPACE },
      { key: 'recruiterJobTitle', fallback: SPACE },
      { key: 'recruiterCompanyName', fallback: SPACE },
      { key: 'recruiterCompanyDescription', fallback: SPACE },
      { key: 'jobPositionName', transform: withArticle, fallback: SPACE },
      { key: 'descriptionOneliner', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
      { key: 'candidateSource', transform: asHiringSource, fallback: SPACE },
    ],
  },
  {
    name: 'application_any_source_passive_chat_any_company',
    purpose: 'reengagement',
    description:
      'Re-opens a conversation naming the hiring company, for a candidate sourced from any channel.',
    whenToUse:
      'The 24h window closed and the role is with a named client company the candidate would recognise.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'recruiterName', fallback: SPACE },
      { key: 'recruiterJobTitle', fallback: SPACE },
      { key: 'recruiterCompanyName', fallback: SPACE },
      { key: 'recruiterCompanyDescription', fallback: SPACE },
      { key: 'jobPositionName', transform: withArticle, fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
      { key: 'candidateSource', transform: asHiringSource, fallback: SPACE },
    ],
  },
  {
    name: 'follow_up',
    purpose: 'follow_up',
    description:
      'Nudges a candidate who went quiet, referencing the last discussion and the next step.',
    whenToUse:
      'The candidate replied earlier and then stopped, and there is a concrete next step to remind them about.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'discussionDate', fallback: 'earlier' },
      { key: 'nextStep', fallback: 'next steps' },
      { key: 'availableDate', fallback: 'tomorrow for a quick chat?' },
      { key: 'recruiterName', fallback: SPACE },
    ],
  },
  {
    name: 'share_video_interview_link_without_button',
    purpose: 'video_interview',
    description:
      'Shares the video interview link and the time it takes, without a button.',
    whenToUse:
      'The candidate needs the video interview link again after the window closed.',
    // The approved copy fixes the duration and question count; only the name
    // and link are dynamic.
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'discussionDate', fallback: '15 minute' },
      { key: 'videoInterviewLink', fallback: SPACE },
      { key: 'nextStep', fallback: 'out time' },
      { key: 'availableDate', fallback: '3-4' },
      { key: 'jobCode', fallback: '48 hours' },
      { key: 'jobPositionName', fallback: 'record' },
    ],
  },
  {
    name: 'walkin_meeting_scheduling',
    purpose: 'meeting_scheduling',
    description:
      'Offers interview slots and asks the candidate to pick one.',
    whenToUse:
      'The candidate needs to be re-engaged to book an interview slot.',
    // The approved copy hardcodes the time and venue; only the name is dynamic.
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'discussionDate', fallback: '11AM' },
      { key: 'availableDate', fallback: 'tomorrow' },
      { key: 'jobLocation', fallback: SPACE },
    ],
  },
  {
    name: 'rejection_template',
    purpose: 'rejection',
    description: 'Closes the conversation politely when the candidate is not a fit.',
    whenToUse:
      'The candidate is being rejected and the window has closed, so the news must go out as a template.',
    // The approved copy fixes the middle two parameters; only the name is dynamic.
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'descriptionOneliner', fallback: 'your profile discussed last week' },
      { key: 'nextStep', fallback: 'internally' },
      { key: 'jobPositionName', fallback: "believe that your profile won't be a good fit" },
    ],
  },
];

const REGISTRY_BY_NAME = new Map(
  WHATSAPP_TEMPLATE_REGISTRY.map((entry) => [entry.name, entry]),
);

export const getWhatsappTemplateEntry = (
  name: string,
): WhatsappTemplateRegistryEntry | undefined => REGISTRY_BY_NAME.get(name);

export const getWhatsappTemplatesByPurpose = (
  purpose: WhatsappTemplatePurpose,
): WhatsappTemplateRegistryEntry[] =>
  WHATSAPP_TEMPLATE_REGISTRY.filter((entry) => entry.purpose === purpose);

// The template to use when the selector cannot decide. Re-engagement has to
// work without the LLM, so this is a fixed choice rather than a guess.
export const DEFAULT_REENGAGEMENT_TEMPLATE =
  'application03_any_source_passive_chat_any';

export const resolveTemplateParams = (
  entry: WhatsappTemplateRegistryEntry,
  context: WhatsappTemplateContext,
): string[] =>
  entry.params.map((param) => {
    const raw = context[param.key] ?? '';
    const value = param.transform ? param.transform(raw, context) : raw;
    const trimmed = value.trim();

    return trimmed.length > 0 ? value : (param.fallback ?? SPACE);
  });
