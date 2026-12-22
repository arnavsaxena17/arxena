// Person and company rows keep separate bags, so one key can mean different
// facts on each
export type OtherFieldKeyScope = 'person' | 'company';

export type OtherFieldKeySource =
  | 'ai_column'
  | 'fitment'
  | 'upload'
  | 'observed';

export type OtherFieldKeyProposal = {
  key: string;
  label?: string;
  description?: string;
  type?: string;
};

export type OtherFieldKeyResolution = {
  proposedKey: string;
  key: string;
  // exact: same key; alias: a known spelling; fingerprint: same words;
  // model: the model judged it the same fact; new: registered now
  matchedBy: 'exact' | 'alias' | 'fingerprint' | 'model' | 'new';
};
