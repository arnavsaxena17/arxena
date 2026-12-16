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

export const CV_SENT_CLIENT_DECISION_OPTIONS = [
  selectOption('PENDING', 'Pending', 'gray', 0),
  selectOption('SHORTLISTED', 'Shortlisted', 'green', 1),
  selectOption('INTERVIEW', 'Interview', 'blue', 2),
  selectOption('OFFER', 'Offer', 'purple', 3),
  selectOption('REJECTED', 'Rejected', 'red', 4),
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

  // project — client lane fields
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

  // cvSent — client-facing presentation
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
      options: CV_SENT_CLIENT_DECISION_OPTIONS,
    },
  },

];
