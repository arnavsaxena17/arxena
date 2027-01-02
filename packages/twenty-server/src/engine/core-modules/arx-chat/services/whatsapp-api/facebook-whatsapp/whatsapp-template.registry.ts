// Meta templates are the only way to message a candidate after the 24h window
// closes, so the set of templates we can send has to be data rather than a
// switch statement: the re-engagement path picks one at runtime, and a new
// template must be sendable without a code change to the sender.
//
// A template is described by what it is for and the ordered body parameters it
// expects. The sender fills those parameters from a context object, so the
// registry never holds candidate data.

import {
  getGreetingName,
  resolveCandidateSourceLabel,
  type CandidateSource,
} from 'twenty-shared/arx';

import { CHASER_TEMPLATES } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-template.const';

// Every value a template body can reference. The sender builds this once per
// send; a registry entry names the keys it needs, in order.
export type WhatsappTemplateContext = {
  // The full name; resolveTemplateParams picks what to greet them with
  candidateFirstName: string;
  recruiterName: string;
  recruiterFirstName: string;
  recruiterJobTitle: string;
  recruiterCompanyName: string;
  recruiterCompanyDescription: string;
  jobPositionName: string;
  jobLocation: string;
  companyName: string;
  descriptionOneliner: string;
  candidateSource: CandidateSource | '';
  // Who recommended them, for a referred candidate
  referrerName: string;
  videoInterviewLink: string;
  discussionDate: string;
  nextStep: string;
  availableDate: string;
  dayText: string;
  meetingWeekdayDate: string;
  meetingShortDate: string;
  recruiterUpdateText: string;
};

export type WhatsappTemplateParamKey = keyof WhatsappTemplateContext;

// A parameter is a context key plus an optional transform. The transform exists
// because a few legacy templates expect a decorated value ("a Senior Engineer",
// "Naukri") rather than the raw field.
export type WhatsappTemplateParam = {
  key?: WhatsappTemplateParamKey;
  // Fixed approved copy that is not candidate data
  literal?: string;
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
  | 'follow_up'
  // Carry on with a candidate who has replied, after the 24h window closed
  | 'replied_follow_up'
  // Proactive update to the recruiter after their 24h window has closed
  | 'recruiter_update';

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

// The legacy templates send "a <job title>"; keep that so existing approved
// copy still reads correctly.
const withArticle = (value: string): string =>
  value.trim().length === 0 ? ' ' : `a ${value.trim()}`;

const SPACE = ' ';

const candidateSourceParam: WhatsappTemplateParam = {
  key: 'candidateSource',
  transform: (value) => resolveCandidateSourceLabel(value),
  fallback: SPACE,
};

const dayTextParam: WhatsappTemplateParam = {
  key: 'dayText',
  fallback: SPACE,
};

const recruiterIntroParams: WhatsappTemplateParam[] = [
  { key: 'candidateFirstName', fallback: SPACE },
  { key: 'recruiterName', fallback: SPACE },
  // A blank here reads as a broken introduction, so unset profiles go out as Arxena
  { key: 'recruiterJobTitle', fallback: 'Director' },
  { key: 'recruiterCompanyName', fallback: 'Arxena Inc' },
  {
    key: 'recruiterCompanyDescription',
    fallback: 'a US based recruitment firm',
  },
];

const application03EightParams: WhatsappTemplateParam[] = [
  ...recruiterIntroParams,
  { key: 'jobPositionName', fallback: SPACE },
  { key: 'companyName', fallback: SPACE },
  { key: 'jobLocation', fallback: SPACE },
];

export const REFERRAL_OPENER_TEMPLATE = 'reference_introduction_template';

export const WHATSAPP_TEMPLATE_REGISTRY: WhatsappTemplateRegistryEntry[] = [
  {
    name: 'application03_any_source_passive_chat_any',
    purpose: 'reengagement',
    description:
      'Re-opens a conversation with the recruiter, role and hiring source, for a candidate sourced from any channel.',
    whenToUse:
      'The 24h window closed and the candidate came from a job board or LinkedIn. This is the default re-engagement template.',
    params: [
      ...recruiterIntroParams,
      { key: 'jobPositionName', transform: withArticle, fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
      candidateSourceParam,
      dayTextParam,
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
      ...recruiterIntroParams,
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
      candidateSourceParam,
      dayTextParam,
    ],
  },
  {
    name: 'application03_chat_tomorrow',
    purpose: 'first_contact',
    description:
      'Introduces the recruiter and the role to a candidate sourced from Naukri, asking for a call tomorrow.',
    whenToUse: 'The candidate has never replied and was sourced from Naukri.',
    params: application03EightParams,
  },
  {
    name: 'application03_linkedin_chat_tomorrow',
    purpose: 'first_contact',
    description:
      'Introduces the recruiter and the role to a candidate sourced from LinkedIn, asking for a call tomorrow.',
    whenToUse: 'The candidate has never replied and was sourced from LinkedIn.',
    params: application03EightParams,
  },
  {
    name: 'application03_naukri_passive_chat_tomorrow',
    purpose: 'reengagement',
    description:
      'Re-opens a conversation with a Naukri candidate, asking for a call tomorrow.',
    whenToUse:
      'The 24h window closed and the candidate was sourced from Naukri.',
    params: application03EightParams,
  },
  {
    name: 'startchat',
    purpose: 'first_contact',
    description:
      'Introduces the recruiter, the role and the hiring company to a candidate who has not replied yet.',
    whenToUse:
      'The candidate has never replied and the role is with a named client company.',
    params: [
      ...recruiterIntroParams,
      candidateSourceParam,
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
    ],
  },
  {
    name: 'generic_all_fields',
    purpose: 'reengagement',
    description:
      'Re-opens a conversation with the recruiter, role, company, hiring source and day.',
    whenToUse:
      'The 24h window closed and the message needs the full set of role and source details.',
    params: [
      ...recruiterIntroParams,
      { key: 'jobPositionName', transform: withArticle, fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      { key: 'jobLocation', fallback: SPACE },
      candidateSourceParam,
      dayTextParam,
      { literal: 'got your resume previously', fallback: SPACE },
    ],
  },
  {
    name: 'share_video_interview_link_without_button',
    purpose: 'video_interview',
    description:
      'Shares the video interview link and the time it takes, without a button.',
    whenToUse:
      'The candidate needs the video interview link again after the window closed.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { literal: '15 minute', fallback: SPACE },
      { key: 'videoInterviewLink', fallback: SPACE },
      { literal: 'out time', fallback: SPACE },
      { literal: 'our 3-4', fallback: SPACE },
      { literal: '48 hours', fallback: SPACE },
      { literal: 'record', fallback: SPACE },
    ],
  },
  {
    name: 'share_video_interview_link_direct',
    purpose: 'video_interview',
    description:
      'Shares the video interview link directly, without the application preamble.',
    whenToUse:
      'The candidate needs the video interview link and the window has closed.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { literal: '15 minute', fallback: SPACE },
      { key: 'videoInterviewLink', fallback: SPACE },
      { literal: '15-20 minutes', fallback: SPACE },
      { literal: '3-4', fallback: SPACE },
    ],
  },
  {
    name: 'walkin_meeting_scheduling',
    purpose: 'meeting_scheduling',
    description:
      'Offers an in-person interview slot and asks the candidate to confirm the visit.',
    whenToUse:
      'The candidate needs to be re-engaged to book an in-person interview slot.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { literal: '11AM', fallback: SPACE },
      { key: 'meetingWeekdayDate', fallback: SPACE },
      { key: 'jobLocation', fallback: 'Kharadi, Pune' },
      { key: 'meetingShortDate', fallback: SPACE },
    ],
  },
  {
    name: 'in_person_meeting_scheduling',
    purpose: 'meeting_scheduling',
    description:
      'Schedules an in-person meeting with the client at a time and location.',
    whenToUse:
      'The candidate has agreed to an in-person meeting and needs the slot confirmed.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { literal: '3PM', fallback: SPACE },
      { key: 'jobLocation', fallback: 'Worli, Mumbai' },
      { key: 'meetingShortDate', fallback: SPACE },
    ],
  },
  {
    name: 'client_interview_scheduling',
    purpose: 'meeting_scheduling',
    description: 'Schedules a client interview and names the interviewer.',
    whenToUse: 'The candidate needs a client interview slot confirmed.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'availableDate', fallback: SPACE },
      { key: 'nextStep', fallback: SPACE },
    ],
  },
  {
    name: 'follow_up_interview_scheduling',
    purpose: 'follow_up',
    description:
      'Nudges a candidate to confirm attendance for an interview scheduled for tomorrow.',
    whenToUse:
      'The candidate has an interview tomorrow and has not confirmed attendance.',
    params: [],
  },
  {
    name: 'check_interest',
    purpose: 'follow_up',
    description:
      'Asks the candidate whether they are still interested in the role.',
    whenToUse: 'The candidate went quiet and a short interest check is enough.',
    params: [{ key: 'candidateFirstName', fallback: SPACE }],
  },
  {
    name: 'check_interest_in_role',
    purpose: 'follow_up',
    description:
      'Asks the candidate whether they want to join the hiring company.',
    whenToUse:
      'The candidate went quiet after learning which company the role is with.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
    ],
  },
  {
    name: 'check_timeframe',
    purpose: 'follow_up',
    description: 'Asks the candidate when they can complete the next step.',
    whenToUse:
      'The candidate went quiet and there is a concrete next step with a deadline.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'nextStep', fallback: SPACE },
      { key: 'availableDate', fallback: SPACE },
    ],
  },
  {
    name: REFERRAL_OPENER_TEMPLATE,
    purpose: 'first_contact',
    description:
      'Introduces the recruiter and the role to someone another candidate recommended, naming who did.',
    whenToUse: 'The candidate was referred and has never replied.',
    params: [
      ...recruiterIntroParams.slice(0, 4),
      { key: 'referrerName', fallback: 'a mutual contact' },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
      dayTextParam,
    ],
  },
  {
    // First in its purpose, so it is also the fallback. Sent by
    // buildChaserMessage, which writes the message into {{3}}.
    name: CHASER_TEMPLATES.candidate.name,
    purpose: 'replied_follow_up',
    description: 'Carries the message that could not be sent, word for word.',
    whenToUse:
      'Always, unless the message asks whether they know someone else for the role.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'recruiterUpdateText', fallback: SPACE },
    ],
  },
  {
    name: 'ask_references',
    purpose: 'replied_follow_up',
    description: 'Asks a candidate the role does not suit for referrals.',
    whenToUse:
      'The message asks for a referral, and they said no or are not a fit.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
    ],
  },
  {
    name: 'ask_references_interested_candidate',
    purpose: 'replied_follow_up',
    description:
      'Asks an interested candidate for referrals for the same role.',
    whenToUse: 'The message asks for a referral, and they had shown interest.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
    ],
  },
  {
    name: 'thank_candidate_application',
    purpose: 'first_contact',
    description:
      'Acknowledges a candidate application and says it is under review.',
    whenToUse: 'The candidate has just applied and needs an acknowledgement.',
    params: [
      { key: 'candidateFirstName', fallback: SPACE },
      { key: 'jobPositionName', fallback: SPACE },
      { key: 'companyName', fallback: SPACE },
    ],
  },
  {
    name: 'arxena_recruiter_update',
    purpose: 'recruiter_update',
    description:
      'Sends a proactive update to the recruiter after their 24h WhatsApp window has closed.',
    whenToUse:
      'The recruiter has not messaged in 24 hours and the agent has a proactive update (candidate news, scheduled task, project focus).',
    params: [
      { key: 'recruiterFirstName', fallback: 'there' },
      {
        key: 'recruiterUpdateText',
        fallback: 'You have a new update in Arxena.',
      },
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

// The only template the recruiter-facing agent can send after the 24h window
export const RECRUITER_UPDATE_TEMPLATE = 'arxena_recruiter_update';

export const resolveTemplateParams = (
  entry: WhatsappTemplateRegistryEntry,
  context: WhatsappTemplateContext,
): string[] =>
  entry.params.map((param) => {
    if (param.literal !== undefined) {
      return param.literal.trim().length > 0
        ? param.literal
        : (param.fallback ?? SPACE);
    }

    const contextValue = param.key ? (context[param.key] ?? '') : '';
    const raw =
      param.key === 'candidateFirstName'
        ? getGreetingName(contextValue)
        : contextValue;
    const value = param.transform ? param.transform(raw, context) : raw;
    const trimmed = value.trim();

    return trimmed.length > 0 ? value : (param.fallback ?? SPACE);
  });
