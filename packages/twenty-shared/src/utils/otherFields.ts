export type OtherFieldsRecord = Record<
  string,
  string | number | boolean | object | null
>;

export type CandidateWithCustomFields = {
  otherFields?: OtherFieldsRecord | null;
};

export const UPLOAD_OTHER_FIELDS_EXCLUDED_KEYS = [
  'age',
  'birth_date',
  'full_name',
  'gender',
  'all_mails',
  'all_numbers',
  'experience_stats',
  'queryId',
  'data_sources',
  'interests',
  'locations',
  'profiles',
  'phone_numbers',
  'tables',
  'socialprofiles',
  'count_promotions',
  'ug_graduation_year',
  'pg_graduation_year',
  'current_role_tenure',
  'total_tenure',
  'total_job_changes',
  'average_tenure',
  'pg_institute_name',
  'ug_graduation_degree',
  'pg_graduation_degree',
  'education_institute_ug',
  'education_type_ug',
  'education_year_ug',
  'education_course_ug',
  'education_institute_pg',
  'education_type_pg',
  'education_year_pg',
  'education_course_pg',
  'ug_institute_name',
  // Person / Candidate already hold these, or they are ingest bookkeeping;
  // copied into otherFields they become a second Name, Location, Added...
  'id',
  'names',
  'first_name',
  'last_name',
  'middle_name',
  'middle_initial',
  'email_address',
  'email_addresses',
  'phone_number',
  'linkedin_url',
  'display_picture',
  'avatar_url',
  'job_title',
  'job_company_name',
  'job_company_id',
  'location_name',
  'profile_title',
  'hiring_naukri_url',
  'resdex_naukri_url',
  'linkedin_profile_id',
  'unique_string_key',
  'data_source',
  'creation_source',
  'creation_particulars',
  'created',
  'last_seen',
  'last_updated',
  'std_last_updated',
  'job_name',
  'upload_count',
  'upload_id',
  'campaign',
  'source',
  'job_process_events',
] as const;

export const toSnakeCaseKey = (fieldName: string): string =>
  fieldName
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_/, '')
    .replace(/__+/g, '_');

export const toCamelCaseKey = (fieldName: string): string =>
  fieldName.replace(/_([a-z])/g, (_match, letter: string) =>
    letter.toUpperCase(),
  );

// Fitment keys (fitmentScore, fitmentOutcome, fitmentReason, ...) are written
// by the judge in camelCase; every copy of a row must use the same key, or the
// CRM copy shows up as a second, stale fitment column
const FITMENT_KEY_PATTERN = /^fitment(_|[A-Z])/;

// The key a field is stored under in otherFields: snake_case, except fitment
// keys, which stay camelCase
export const toOtherFieldsKey = (fieldName: string): string =>
  FITMENT_KEY_PATTERN.test(fieldName)
    ? toCamelCaseKey(fieldName)
    : toSnakeCaseKey(fieldName);

// Sources spell one fact several ways: snake_case from the Arxena profile
// record, Bright Data's own names, older drafts. Every spelling maps to the
// draft's camelCase key, so the fact gets one column, not three.
export const OTHER_FIELDS_KEY_ALIASES: Readonly<Record<string, string>> = {
  experienceYears: 'inferredYearsExperience',
  yearsOfExperience: 'inferredYearsExperience',
  totalExperience: 'inferredYearsExperience',
  salary: 'inferredSalary',
  currentSalary: 'inferredSalary',
  city: 'locationName',
  location: 'locationName',
  currentLocation: 'locationName',
  currentCompany: 'jobCompanyName',
  currentCompanyName: 'jobCompanyName',
  companyName: 'jobCompanyName',
  name: 'fullName',
  linkedinLink: 'linkedinUrl',
  skills: 'keySkills',
};

export const toCanonicalOtherFieldsKey = (fieldName: string): string => {
  const camelKey = toCamelCaseKey(fieldName);

  return OTHER_FIELDS_KEY_ALIASES[camelKey] ?? camelKey;
};

// Words that name the same thing in a key; each maps to one spelling so
// exp15Plus and experience15Plus read as the same fact
const OTHER_FIELDS_KEY_TOKEN_SYNONYMS: Readonly<Record<string, string>> = {
  exp: 'experience',
  expt: 'experience',
  experienced: 'experience',
  yr: 'year',
  yrs: 'year',
  yoe: 'experience',
  '+': 'plus',
  above: 'plus',
  over: 'plus',
  gte: 'plus',
  min: 'plus',
  minimum: 'plus',
  atleast: 'plus',
  mgmt: 'management',
  mgr: 'manager',
  mfg: 'manufacturing',
  ops: 'operation',
  operations: 'operation',
  loc: 'location',
  sal: 'salary',
  ctc: 'salary',
  co: 'company',
  org: 'company',
  num: 'count',
  no: 'count',
  cnt: 'count',
};

const OTHER_FIELDS_KEY_STOP_TOKENS = new Set([
  'a',
  'an',
  'the',
  'is',
  'of',
  'in',
  'has',
  'have',
  'with',
  'and',
  'for',
  'at',
  'to',
]);

const singularizeToken = (token: string): string => {
  if (token.length <= 3) {
    return token;
  }

  if (token.endsWith('ies')) {
    return `${token.slice(0, -3)}y`;
  }

  // plus, status, analysis, address are not plurals
  return token.endsWith('s') && !/(ss|us|is)$/.test(token)
    ? token.slice(0, -1)
    : token;
};

const splitKeyTokens = (fieldName: string): string[] =>
  fieldName
    .replace(/\+/g, ' plus ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([a-zA-Z])([0-9])/g, '$1 $2')
    .replace(/([0-9])([a-zA-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0)
    .map((token) => OTHER_FIELDS_KEY_TOKEN_SYNONYMS[token] ?? token)
    .map(singularizeToken)
    .filter((token) => !OTHER_FIELDS_KEY_STOP_TOKENS.has(token));

const joinFingerprint = (tokens: string[]): string =>
  [...new Set(tokens)].sort().join('_');

// An alias spelled differently still folds into its target
// (yrs_of_exp reads like experienceYears, which is inferredYearsExperience)
let aliasFingerprints: Map<string, string> | null = null;

const readAliasFingerprints = (): Map<string, string> => {
  if (aliasFingerprints === null) {
    aliasFingerprints = new Map(
      Object.entries(OTHER_FIELDS_KEY_ALIASES).map(([alias, target]) => [
        joinFingerprint(splitKeyTokens(alias)),
        joinFingerprint(splitKeyTokens(target)),
      ]),
    );
  }

  return aliasFingerprints;
};

// The words a key is made of after casing, digits, abbreviations and plurals
// are taken out: exp15Plus -> experience, 15, plus
export const toOtherFieldsKeyTokens = (fieldName: string): string[] =>
  splitKeyTokens(toCanonicalOtherFieldsKey(fieldName));

// Two keys with one fingerprint hold the same fact and must share a column.
// Word order is ignored (sanitaryInsulator = insulatorSanitary).
export const toOtherFieldsKeyFingerprint = (fieldName: string): string => {
  const fingerprint = joinFingerprint(toOtherFieldsKeyTokens(fieldName));

  return readAliasFingerprints().get(fingerprint) ?? fingerprint;
};

export const questionTextToKey = (question: string): string =>
  toSnakeCaseKey(
    question
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, ''),
  );

export const parseOtherFieldValue = (
  value: unknown,
): string | number | boolean | object | null => {
  if (value === null || value === undefined) {
    return null;
  }

  if (typeof value !== 'string') {
    return value as string | number | boolean | object;
  }

  const trimmed = value.trim();

  if (trimmed === '') {
    return null;
  }

  try {
    return JSON.parse(trimmed) as string | number | boolean | object;
  } catch {
    return value;
  }
};

export const normalizeOtherFields = (
  otherFields: unknown,
): OtherFieldsRecord => {
  if (
    !otherFields ||
    typeof otherFields !== 'object' ||
    Array.isArray(otherFields)
  ) {
    return {};
  }

  return otherFields as OtherFieldsRecord;
};

export const buildOtherFieldsFromUnmapped = (
  unmappedCandidateObject: Array<{ key: string; value: unknown }>,
  excludedFields: readonly string[] = UPLOAD_OTHER_FIELDS_EXCLUDED_KEYS,
): OtherFieldsRecord => {
  const otherFields: OtherFieldsRecord = {};

  for (const field of unmappedCandidateObject) {
    // The list is snake_case; draft keys arrive camelCase (fullName)
    if (
      !field.key ||
      excludedFields.includes(field.key) ||
      excludedFields.includes(toSnakeCaseKey(field.key))
    ) {
      continue;
    }

    if (
      field.value === null ||
      field.value === undefined ||
      field.value === ''
    ) {
      continue;
    }

    const key = toOtherFieldsKey(field.key);
    otherFields[key] = parseOtherFieldValue(field.value);
  }

  return otherFields;
};

export const mergeOtherFields = (
  existing: unknown,
  patch: Record<string, unknown>,
): OtherFieldsRecord => {
  const base = normalizeOtherFields(existing);
  const merged: OtherFieldsRecord = { ...base };

  for (const [rawKey, rawValue] of Object.entries(patch)) {
    const key = toOtherFieldsKey(rawKey);

    if (rawValue === null || rawValue === undefined || rawValue === '') {
      delete merged[key];
      continue;
    }

    merged[key] = parseOtherFieldValue(rawValue);
  }

  return merged;
};

export const otherFieldsToFlatRow = (
  otherFields: unknown,
): Record<string, string | number | boolean | object | null> => {
  const normalized = normalizeOtherFields(otherFields);
  const flatRow: Record<string, string | number | boolean | object | null> = {};

  for (const [key, value] of Object.entries(normalized)) {
    flatRow[toCamelCaseKey(key)] = value;
  }

  return flatRow;
};

export const isOtherFieldsEmpty = (otherFields: unknown): boolean =>
  Object.keys(normalizeOtherFields(otherFields)).length === 0;

export const getResolvedOtherFields = (
  candidate: CandidateWithCustomFields,
): OtherFieldsRecord => normalizeOtherFields(candidate.otherFields);

export const getCandidateCustomField = (
  candidate: CandidateWithCustomFields,
  fieldName: string,
): string | number | boolean | object | null | undefined => {
  const resolved = getResolvedOtherFields(candidate);
  const snakeKey = toSnakeCaseKey(fieldName);
  const camelKey = toCamelCaseKey(snakeKey);

  if (snakeKey in resolved) {
    return resolved[snakeKey];
  }

  if (camelKey in resolved) {
    return resolved[camelKey];
  }

  return undefined;
};

/**
 * Resolve a field from a flattened candidate row (e.g. after otherFieldsToFlatRow),
 * accepting either snake_case or camelCase keys from AI filter selectedMetadataFields.
 * Identity fields resolve only from nested people (never Candidate root).
 */
export const getValueFromCandidateRecord = (
  candidate: Record<string, unknown>,
  fieldName: string,
): unknown => {
  const people =
    candidate.people && typeof candidate.people === 'object'
      ? (candidate.people as Record<string, unknown>)
      : undefined;

  const personIdentityFields = new Set([
    'email',
    'emails',
    'phone',
    'phoneNumber',
    'phones',
    'linkedinUrl',
    'linkedinLink',
    'linkedinProfileId',
    'jobTitle',
    'jobCompanyName',
    'locationName',
    'uniqueStringKey',
    'displayPicture',
    'avatarUrl',
    'hiringNaukriUrl',
    'resdexNaukriUrl',
    'linkedinProfile',
    'linkedinPosts',
    'outreachPreferredChannel',
  ]);

  if (people) {
    if (Object.prototype.hasOwnProperty.call(people, fieldName)) {
      return people[fieldName];
    }

    const peopleFieldAliases: Record<string, string> = {
      linkedinUrl: 'linkedinLink',
      email: 'emails',
      phoneNumber: 'phones',
      phone: 'phones',
    };
    const peopleAlias = peopleFieldAliases[fieldName];

    if (
      peopleAlias &&
      Object.prototype.hasOwnProperty.call(people, peopleAlias)
    ) {
      return people[peopleAlias];
    }
  }

  if (personIdentityFields.has(fieldName)) {
    return undefined;
  }

  if (Object.prototype.hasOwnProperty.call(candidate, fieldName)) {
    return candidate[fieldName];
  }

  const snakeKey = toSnakeCaseKey(fieldName);
  if (
    snakeKey !== fieldName &&
    Object.prototype.hasOwnProperty.call(candidate, snakeKey)
  ) {
    return candidate[snakeKey];
  }

  const camelKey = toCamelCaseKey(snakeKey);
  if (
    camelKey !== fieldName &&
    camelKey !== snakeKey &&
    Object.prototype.hasOwnProperty.call(candidate, camelKey)
  ) {
    return candidate[camelKey];
  }

  return undefined;
};

export const hasMeaningfulCandidateFieldValue = (value: unknown): boolean => {
  if (value === null || value === undefined) {
    return false;
  }

  if (typeof value === 'string' && value.trim() === '') {
    return false;
  }

  if (Array.isArray(value) && value.length === 0) {
    return false;
  }

  return true;
};

export const collectOtherFieldKeys = (
  candidates: CandidateWithCustomFields[],
): string[] => {
  const keys = new Set<string>();

  for (const candidate of candidates) {
    const resolved = getResolvedOtherFields(candidate);

    for (const key of Object.keys(resolved)) {
      keys.add(key);
    }
  }

  return Array.from(keys);
};

export const isJsonColumnEmpty = (value: unknown): boolean => {
  if (value === null || value === undefined) {
    return true;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();

    if (
      trimmed === '' ||
      trimmed === '{}' ||
      trimmed === '[]' ||
      trimmed === 'null'
    ) {
      return true;
    }

    try {
      const parsed = JSON.parse(trimmed) as unknown;

      if (Array.isArray(parsed)) {
        return parsed.length === 0;
      }

      if (typeof parsed === 'object' && parsed !== null) {
        return Object.keys(parsed).length === 0;
      }
    } catch {
      return false;
    }
  }

  if (Array.isArray(value)) {
    return value.length === 0;
  }

  if (typeof value === 'object') {
    return Object.keys(value).length === 0;
  }

  return false;
};

export type LegacyFieldValueRow = {
  fieldName: string;
  value: string;
};

export const buildOtherFieldsFromLegacyRows = (
  rows: LegacyFieldValueRow[],
): OtherFieldsRecord => {
  const otherFields: OtherFieldsRecord = {};

  for (const row of rows) {
    if (
      !row.fieldName ||
      row.value === null ||
      row.value === undefined ||
      row.value === ''
    ) {
      continue;
    }

    otherFields[toOtherFieldsKey(row.fieldName)] = parseOtherFieldValue(
      row.value,
    );
  }

  return otherFields;
};

export const mergeChatQuestionsPreservingOrder = (
  existingQuestions: string[],
  newQuestions: string[],
): string[] => {
  const merged = [...existingQuestions];

  for (const question of newQuestions) {
    const trimmed = question.trim();

    if (!trimmed || merged.includes(trimmed)) {
      continue;
    }

    merged.push(trimmed);
  }

  return merged;
};

export const questionsRequireAnswerRemap = (
  oldQuestions: string[],
  newQuestions: string[],
): boolean => {
  const normalizedOld = oldQuestions
    .map((question) => question.trim())
    .filter(Boolean);
  const normalizedNew = newQuestions
    .map((question) => question.trim())
    .filter(Boolean);

  if (normalizedOld.length === 0) {
    return false;
  }

  const sharedLength = Math.min(normalizedOld.length, normalizedNew.length);

  for (let index = 0; index < sharedLength; index++) {
    if (normalizedOld[index] !== normalizedNew[index]) {
      return true;
    }
  }

  return normalizedOld.length > normalizedNew.length;
};

export const parseRowOtherFields = (
  row: Record<string, unknown>,
): OtherFieldsRecord =>
  normalizeOtherFields(row.otherFields ?? row.otherfields);

export const remapOtherFieldsForQuestionChanges = (
  otherFields: OtherFieldsRecord,
  oldQuestions: string[],
  newQuestions: string[],
): OtherFieldsRecord => {
  const remapped = { ...otherFields };

  for (let index = 0; index < oldQuestions.length; index++) {
    const oldQuestion = oldQuestions[index]?.trim();
    const newQuestion = newQuestions[index]?.trim();

    if (!oldQuestion || !newQuestion || oldQuestion === newQuestion) {
      continue;
    }

    const oldKey = questionTextToKey(oldQuestion);
    const newKey = questionTextToKey(newQuestion);

    if (oldKey in remapped) {
      remapped[newKey] = remapped[oldKey];
      delete remapped[oldKey];
    }
  }

  return remapped;
};
