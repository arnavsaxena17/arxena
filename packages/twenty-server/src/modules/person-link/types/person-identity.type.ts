export type PersonIdentity = {
  personId?: string | null;
  uniqueStringKey?: string | null;
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  linkedinUrl?: string | null;
  companyId?: string | null;
  companyName?: string | null;
};

export type PersonMatchReason =
  | 'personId'
  | 'uniqueStringKey'
  | 'email'
  | 'linkedin'
  | 'phone'
  | 'nameAndCompany';

export type PersonResolution =
  | {
      outcome: 'matched' | 'restored';
      personId: string;
      reason: PersonMatchReason;
    }
  | { outcome: 'created'; personId: string }
  // Nothing to identify a Person by
  | { outcome: 'missing'; personId: null };
