export const SERVICE_AGREEMENT_STATUSES = [
  'SENT',
  'CHANGES_REQUESTED',
  // A copy came back that nobody could check automatically
  'RETURNED',
  'SIGNED',
  'WAIVED',
] as const;

export type ServiceAgreementStatus =
  (typeof SERVICE_AGREEMENT_STATUSES)[number];

// One per workspace, so an agency never sends another agency's contract
export type ServiceAgreementSettings = {
  templateId: string;
  // Off: only the recruiter can have the agreement sent
  isClientSendingEnabled: boolean;
  // Values the template uses, such as the notice period or the retainer
  terms: Record<string, unknown>;
  // Reads the signed copy, so it must accept PDFs and images. Null: the
  // workspace's smart model.
  checkModelId: string | null;
};

export type AgreementCompanyDetails = {
  legalName: string;
  address?: string | null;
  gstNumber?: string | null;
  registrationNumber?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  invoiceContact?: string | null;
};

export type AgreementChannel = 'whatsapp' | 'email';

export type AgreementEmail = {
  // Left out: the address on the client's record
  to?: string;
  subject: string;
  body: string;
};

export type AgreementContext = {
  settings: ServiceAgreementSettings;
  clientContactId: string;
  contactName: string | null;
  phoneDigits: string | null;
  personId: string | null;
  contactEmail: string | null;
  // The mailbox agreements to this client are emailed from
  mailboxId: string | null;
  companyId: string | null;
  companyName: string | null;
  legalName: string | null;
  gstNumber: string | null;
  status: ServiceAgreementStatus | null;
  sentAt: string | null;
  signedAt: string | null;
  latestProjectId: string | null;
  latestProjectName: string | null;
};

export type AgreementScope = {
  workspaceId: string;
  clientContactId: string;
  projectId: string | null;
};
