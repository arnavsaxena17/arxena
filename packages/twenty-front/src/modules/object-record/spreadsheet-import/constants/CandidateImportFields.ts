import { CANDIDATE_CONVERSATION_STATUS_DEFINITIONS } from 'twenty-shared/arx';
import { type SpreadsheetImportField } from '@/spreadsheet-import/types';
import { type IconComponent } from 'twenty-ui/icon';
import { FieldMetadataType } from '~/generated-metadata/graphql';

// ARX candidate fields not always present in object metadata — inject for spreadsheet mapping
export const getCandidateSpecificImportFields = (
  getIcon: (iconName: string) => IconComponent,
): SpreadsheetImportField[] => {
  const createField = (
    field: Omit<
      SpreadsheetImportField,
      'fieldMetadataItemId' | 'isNestedField' | 'Icon'
    > & { iconName: string },
  ): SpreadsheetImportField => ({
    Icon: getIcon(field.iconName),
    label: field.label,
    key: field.key,
    fieldMetadataItemId: `arx-candidate-import-${field.key}`,
    fieldType: field.fieldType,
    fieldMetadataType: field.fieldMetadataType,
    fieldValidationDefinitions: field.fieldValidationDefinitions,
    isNestedField: false,
  });

  return [
    createField({
      iconName: 'IconUsers',
      label: 'Status',
      key: 'status',
      fieldType: {
        type: 'select',
        options: [
          { label: 'Not Interested', value: 'NOT_INTERESTED' },
          { label: 'Interested', value: 'INTERESTED' },
          { label: 'CV Received', value: 'CV_RECEIVED' },
          { label: 'Not Fit', value: 'NOT_FIT' },
          { label: 'Sourced', value: 'SOURCED' },
          { label: 'Screening', value: 'SCREENING' },
          { label: 'Recruiter Interview', value: 'RECRUITER_INTERVIEW' },
          { label: 'CV Sent', value: 'CV_SENT' },
          { label: 'Client Interview', value: 'CLIENT_INTERVIEW' },
          { label: 'Negotiation', value: 'NEGOTIATION' },
        ],
      },
      fieldMetadataType: FieldMetadataType.SELECT,
    }),
    createField({
      iconName: 'IconUsers',
      label: 'Conversation Status',
      key: 'candConversationStatus',
      fieldType: {
        type: 'select',
        options: CANDIDATE_CONVERSATION_STATUS_DEFINITIONS.map(
          (definition) => ({
            label: definition.label,
            value: definition.value,
          }),
        ),
      },
      fieldMetadataType: FieldMetadataType.SELECT,
    }),
    createField({
      iconName: 'IconPhone',
      label: 'Remarks',
      key: 'remarks',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconPencilStar',
      label: 'Source',
      key: 'source',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconMessageCircle',
      label: 'Messaging Channel',
      key: 'messagingChannel',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconLink',
      label: 'Resdex Naukri URL',
      key: 'resdexNaukriUrl',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.LINKS,
    }),
    createField({
      iconName: 'IconLink',
      label: 'Hiring Naukri URL',
      key: 'hiringNaukriUrl',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.LINKS,
    }),
    createField({
      iconName: 'IconBrandWhatsapp',
      label: 'WhatsApp Provider',
      key: 'whatsappProvider',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconMessageNumber',
      label: 'Chat Count',
      key: 'chatCount',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.NUMBER,
    }),
    createField({
      iconName: 'IconPencilStar',
      label: 'Campaign',
      key: 'campaign',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconBuilding',
      label: 'Job Company Name',
      key: 'jobCompanyName',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.TEXT,
    }),
    createField({
      iconName: 'IconJson',
      label: 'Job Specific Fields',
      key: 'jobSpecificFields',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.RAW_JSON,
    }),
    createField({
      iconName: 'IconJson',
      label: 'Shortlist Object',
      key: 'shortlistObj',
      fieldType: { type: 'input' },
      fieldMetadataType: FieldMetadataType.RAW_JSON,
    }),
  ];
};
