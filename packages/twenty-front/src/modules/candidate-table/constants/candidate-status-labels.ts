import {
  CANDIDATE_CONVERSATION_STATUS_LABELS as SHARED_CANDIDATE_CONVERSATION_STATUS_LABELS,
  MESSAGING_CHANNEL_SELECT_VALUES,
} from 'twenty-shared/arx';

export const STATUS_LABELS: Record<string, string> = {
  NOT_INTERESTED: 'Not Interested',
  INTERESTED: 'Interested',
  CV_RECEIVED: 'CV Received',
  NOT_FIT: 'Not Fit',
  SCREENING: 'Screening',
  RECRUITER_INTERVIEW: 'Recruiter Interview',
  CV_SENT: 'CV Sent',
  CLIENT_INTERVIEW: 'Client Interview',
  NEGOTIATION: 'Negotiation',
};

// One list with the server, the classifier and the recruiter agent
export const CANDIDATE_CONVERSATION_STATUS_LABELS: Record<string, string> =
  SHARED_CANDIDATE_CONVERSATION_STATUS_LABELS;

export const MESSAGING_CHANNEL_OPTIONS = [...MESSAGING_CHANNEL_SELECT_VALUES];
