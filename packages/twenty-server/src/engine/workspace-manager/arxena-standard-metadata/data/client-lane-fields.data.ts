import { type ArxenaFieldWithObject } from 'src/engine/workspace-manager/arxena-standard-metadata/data/arxena-metadata-types';

const selectOption = (
  value: string,
  label: string,
  color: string,
  position: number,
) => ({
  value,
  label,
  color,
  position,
});

export const CLIENT_CONTACT_ROLE_OPTIONS = [
  selectOption('HIRING_MANAGER', 'Hiring Manager', 'blue', 0),
  selectOption('RECRUITER', 'Recruiter', 'turquoise', 1),
  selectOption('AGENCY_PARTNER', 'Agency Partner', 'purple', 2),
  selectOption('OTHER', 'Other', 'gray', 3),
];

export const PROJECT_CLIENT_TYPE_OPTIONS = [
  selectOption('COMPANY', 'Company', 'blue', 0),
  selectOption('AGENCY', 'Agency', 'purple', 1),
];

export const PROJECT_STATUS_OPTIONS = [
  selectOption('DRAFT', 'Draft', 'gray', 0),
  selectOption('OPEN', 'Open', 'green', 1),
  selectOption('ON_HOLD', 'On Hold', 'orange', 2),
  selectOption('CLOSED', 'Closed', 'red', 3),
  selectOption('FILLED', 'Filled', 'turquoise', 4),
];

export const CLIENT_DECISION_OPTIONS = [
  selectOption('PENDING', 'Pending', 'gray', 0),
  selectOption('SHORTLISTED', 'Shortlisted', 'green', 1),
  selectOption('INTERVIEW', 'Interview', 'blue', 2),
  selectOption('OFFER', 'Offer', 'purple', 3),
  selectOption('REJECTED', 'Rejected', 'red', 4),
];

export const AUDIENCE_OPTIONS = [
  selectOption('RECRUITER', 'Recruiter only', 'gray', 0),
  selectOption('CLIENT', 'Client', 'blue', 1),
  selectOption('CANDIDATE', 'Candidate', 'green', 2),
];

export const getClientLaneFieldsData = (
  objectsNameIdMap: Record<string, string>,
): ArxenaFieldWithObject[] => [
  // clientContact — role record on a Person, like Candidate
  {
    objectName: 'clientContact',
    field: {
      description: 'Role of this contact on the client side',
      icon: 'IconUserStar',
      label: 'Client Role',
      name: 'clientRole',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'SELECT',
      options: CLIENT_CONTACT_ROLE_OPTIONS,
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Login user for this contact, when they have one',
      icon: 'IconUser',
      label: 'User Id',
      name: 'userId',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'TEXT',
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Workspace member for this contact, when they have one',
      icon: 'IconUserCircle',
      label: 'Workspace Member Id',
      name: 'workspaceMemberId',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'TEXT',
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Whether this contact can share or update requirements',
      icon: 'IconCheck',
      label: 'Can Share Requirements',
      name: 'canShareRequirements',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'BOOLEAN',
      defaultValue: true,
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Whether this contact can view shared shortlists',
      icon: 'IconCheck',
      label: 'Can View Shortlists',
      name: 'canViewShortlists',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'BOOLEAN',
      defaultValue: true,
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Whether this contact can give candidate feedback',
      icon: 'IconCheck',
      label: 'Can Give Feedback',
      name: 'canGiveFeedback',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'BOOLEAN',
      defaultValue: true,
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description:
        'Agency contacts only: whether the end client may be named to this contact',
      icon: 'IconEye',
      label: 'Can See End Client',
      name: 'canSeeEndClient',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'BOOLEAN',
      defaultValue: false,
    },
  },
  {
    objectName: 'clientContact',
    field: {
      description: 'Extra client-lane data',
      icon: 'IconJson',
      label: 'Other fields',
      name: 'otherFields',
      objectMetadataId: objectsNameIdMap.clientContact,
      type: 'RAW_JSON',
    },
  },

  // note and task — who may be told about the record. Recruiters always see it.
  ...['note', 'task'].map((objectName) => ({
    objectName,
    field: {
      description:
        'Who the agents may share this with. Recruiters always see everything.',
      icon: 'IconEye',
      label: 'Audience',
      name: 'audience',
      objectMetadataId: objectsNameIdMap[objectName],
      type: 'SELECT',
      options: AUDIENCE_OPTIONS,
      defaultValue: "'RECRUITER'",
    },
  })),

  // project — client lane fields
  {
    objectName: 'project',
    field: {
      description:
        'What the candidate chat may tell candidates about this role. Approved by the recruiter; internal criteria stay out of it.',
      icon: 'IconMessage2',
      label: 'Candidate Guidance',
      name: 'candidateGuidance',
      objectMetadataId: objectsNameIdMap.project,
      type: 'TEXT',
    },
  },
  {
    objectName: 'project',
    field: {
      description: 'Whether the client is an end employer or a recruitment agency',
      icon: 'IconBuilding',
      label: 'Client Type',
      name: 'clientType',
      objectMetadataId: objectsNameIdMap.project,
      type: 'SELECT',
      options: PROJECT_CLIENT_TYPE_OPTIONS,
    },
  },
  {
    objectName: 'project',
    field: {
      description: 'Lifecycle of the client project',
      icon: 'IconStatusChange',
      label: 'Project Status',
      name: 'projectStatus',
      objectMetadataId: objectsNameIdMap.project,
      type: 'SELECT',
      options: PROJECT_STATUS_OPTIONS,
    },
  },
  {
    objectName: 'project',
    field: {
      description: "The client's own words for the requirement",
      icon: 'IconFileText',
      label: 'Client Requirements',
      name: 'clientRequirements',
      objectMetadataId: objectsNameIdMap.project,
      type: 'TEXT',
    },
  },
  {
    objectName: 'project',
    field: {
      description: 'Client-safe summary of the project',
      icon: 'IconFileText',
      label: 'Client Brief',
      name: 'clientBrief',
      objectMetadataId: objectsNameIdMap.project,
      type: 'TEXT',
    },
  },

  // candidate — client-facing presentation, kept on the candidate row so the
  // client lane never needs the optional Shortlist Presentation objects
  {
    objectName: 'candidate',
    field: {
      description: 'When the candidate was shared with the client',
      icon: 'IconClock',
      label: 'Shared At',
      name: 'sharedAt',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'DATE_TIME',
    },
  },
  {
    objectName: 'candidate',
    field: {
      description: 'Feedback the client gave on this candidate',
      icon: 'IconMessage',
      label: 'Client Feedback',
      name: 'clientFeedback',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'TEXT',
    },
  },
  {
    objectName: 'candidate',
    field: {
      description: 'What the client decided about this candidate',
      icon: 'IconCheck',
      label: 'Client Decision',
      name: 'clientDecision',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'SELECT',
      options: CLIENT_DECISION_OPTIONS,
    },
  },

  // candidate — process stage data, one JSON object per stage so the lanes
  // never have to overload otherFields
  {
    objectName: 'candidate',
    field: {
      description: 'Screening stage data: questions, answers, scores, outcome',
      icon: 'IconClipboardCheck',
      label: 'Screening',
      name: 'screening',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'RAW_JSON',
    },
  },
  {
    objectName: 'candidate',
    field: {
      description:
        'Interview stage data: rounds, panel members, slots, reminders, feedback',
      icon: 'IconCalendarEvent',
      label: 'Interview',
      name: 'interview',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'RAW_JSON',
    },
  },
  {
    objectName: 'candidate',
    field: {
      description:
        'Offer stage data: budget, negotiation, supporting documents, offer letter, signed copy, joining date',
      icon: 'IconFileCheck',
      label: 'Offer',
      name: 'offer',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'RAW_JSON',
    },
  },
  {
    objectName: 'candidate',
    field: {
      description: 'Joining stage data: joining date, reminders, joined status',
      icon: 'IconUserCheck',
      label: 'Joining',
      name: 'joining',
      objectMetadataId: objectsNameIdMap.candidate,
      type: 'RAW_JSON',
    },
  },

  // cvSent — kept for the optional Shortlist Presentation app manifest only;
  // filtered out of Arxena Standard
  {
    objectName: 'cvSent',
    field: {
      description: 'When the shortlist was shared with the client',
      icon: 'IconClock',
      label: 'Shared At',
      name: 'sharedAt',
      objectMetadataId: objectsNameIdMap.cvSent,
      type: 'DATE_TIME',
    },
  },
  {
    objectName: 'cvSent',
    field: {
      description: 'Feedback the client gave on this candidate',
      icon: 'IconMessage',
      label: 'Client Feedback',
      name: 'clientFeedback',
      objectMetadataId: objectsNameIdMap.cvSent,
      type: 'TEXT',
    },
  },
  {
    objectName: 'cvSent',
    field: {
      description: 'What the client decided about this candidate',
      icon: 'IconCheck',
      label: 'Client Decision',
      name: 'clientDecision',
      objectMetadataId: objectsNameIdMap.cvSent,
      type: 'SELECT',
      options: CLIENT_DECISION_OPTIONS,
    },
  },
];
