import { CANDIDATE_BOOLEAN_FLAG_KEYS } from '../../arx/candidateFlags';
import { OUTREACH_DRAFT_TEMPLATE_KEYS } from '../../arx/outreachDraftTemplates';

const OUTREACH_ANALYTICS_CANDIDATE_JSON_PATH_KEYS = [
  'enrolledAt',
  'connectionSentAt',
  'connectionAcceptedAt',
  'meetingBookedAt',
  'firstContactAt',
  'firstOutboundAt',
  'lastOutboundAt',
  'firstInboundAt',
  'lastInboundAt',
  'updatedAt',
  'daysToFirstContact',
  'timeToFirstContactBucket',
  'daysToMeetingBooked',
  'timeToMeetingBucket',
  'daysFromConnectionToAccept',
  'daysFromConnectionToMeeting',
  'lastOutboundMessageKind',
  'convertedOnMessageKind',
  'resumeAt',
  'stageBeforeDefer',
] as const;

const OUTREACH_ANALYTICS_COMPANY_JSON_PATH_KEYS = [
  ...OUTREACH_ANALYTICS_CANDIDATE_JSON_PATH_KEYS,
  'firstReplyAt',
  'meetingHeldAt',
  'peopleTargeted',
  'peopleReached',
  'coverageScore',
  'coverageBucket',
  'firstContactChannel',
  'channelsUsed',
] as const;

const OUTREACH_CONFIG_JSON_PATH_KEYS = [
  'maxPersonasPerCompany',
  'inMailFallbackEnabled',
  'sendTimezone',
  'sendWindowStart',
  'sendWindowEnd',
  'sendWindowDays',
  'updatedAt',
] as const;

const CANDIDATE_FLAGS_JSON_PATH_KEYS = [
  ...CANDIDATE_BOOLEAN_FLAG_KEYS,
  'lastEngagementChatControl',
] as const;

// Setup → Draft messages stores one attachment list per template key. The
// sequencer's send steps reference these paths, so they must be known or the
// variable chip renders "Not Found" even though the files are uploaded.
const OUTREACH_DRAFT_ATTACHMENTS_JSON_PATH_KEYS = OUTREACH_DRAFT_TEMPLATE_KEYS;

// Setup → Sender profile. The calendar invite description reads `brief`.
const OUTREACH_SENDER_PROFILE_JSON_PATH_KEYS = [
  'targetTitles',
  'locations',
  'brief',
  'collateralFiles',
] as const;

const KNOWN_RAW_JSON_PATH_KEYS_BY_FIELD_NAME: Record<
  string,
  readonly string[]
> = {
  outreachSpeedTimestamps: OUTREACH_ANALYTICS_CANDIDATE_JSON_PATH_KEYS,
  // Candidate and company both use outreachAnalytics; company keys are a
  // superset of candidate keys, so one list covers both objects.
  outreachAnalytics: OUTREACH_ANALYTICS_COMPANY_JSON_PATH_KEYS,
  outreachConfig: OUTREACH_CONFIG_JSON_PATH_KEYS,
  candidateFlags: CANDIDATE_FLAGS_JSON_PATH_KEYS,
  outreachDraftAttachments: OUTREACH_DRAFT_ATTACHMENTS_JSON_PATH_KEYS,
  outreachSenderProfile: OUTREACH_SENDER_PROFILE_JSON_PATH_KEYS,
};

export const getKnownRawJsonPathKeysForField = (
  fieldName: string,
): readonly string[] | undefined =>
  KNOWN_RAW_JSON_PATH_KEYS_BY_FIELD_NAME[fieldName];
