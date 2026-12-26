import { type ServiceAgreementStatus } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import { type ArxenaFieldWithObject } from 'src/engine/workspace-manager/arxena-standard-metadata/data/arxena-metadata-types';

const STATUS_OPTIONS: Array<{
  value: ServiceAgreementStatus;
  label: string;
  color: string;
  position: number;
}> = [
  { value: 'SENT', label: 'Sent', color: 'blue', position: 0 },
  {
    value: 'CHANGES_REQUESTED',
    label: 'Changes requested',
    color: 'orange',
    position: 1,
  },
  {
    value: 'RETURNED',
    label: 'Returned to check',
    color: 'yellow',
    position: 2,
  },
  { value: 'SIGNED', label: 'Signed', color: 'green', position: 3 },
  { value: 'WAIVED', label: 'Waived', color: 'gray', position: 4 },
];

// On the company, so one signed agreement covers all of its roles
export const getServiceAgreementFieldsData = (
  objectsNameIdMap: Record<string, string>,
): ArxenaFieldWithObject[] =>
  [
    {
      description: 'Where the service agreement with this company stands',
      icon: 'IconFileCheck',
      label: 'Service Agreement',
      name: 'serviceAgreementStatus',
      type: 'SELECT',
      options: STATUS_OPTIONS,
    },
    {
      description: 'When the service agreement was last sent',
      icon: 'IconSend',
      label: 'Agreement Sent At',
      name: 'serviceAgreementSentAt',
      type: 'DATE_TIME',
    },
    {
      description: 'When the signed service agreement was accepted',
      icon: 'IconCalendarCheck',
      label: 'Agreement Signed At',
      name: 'serviceAgreementSignedAt',
      type: 'DATE_TIME',
    },
    {
      description: 'Full registered name of the company',
      icon: 'IconBuildingSkyscraper',
      label: 'Legal Name',
      name: 'legalName',
      type: 'TEXT',
    },
    {
      description: 'GST number that invoices are made out to',
      icon: 'IconReceiptTax',
      label: 'GST Number',
      name: 'gstNumber',
      type: 'TEXT',
    },
    {
      description: 'Company registration number (CIN)',
      icon: 'IconId',
      label: 'Company Registration Number',
      name: 'companyRegistrationNumber',
      type: 'TEXT',
    },
  ].map((field) => ({
    objectName: 'company',
    field: { ...field, objectMetadataId: objectsNameIdMap.company },
  }));
