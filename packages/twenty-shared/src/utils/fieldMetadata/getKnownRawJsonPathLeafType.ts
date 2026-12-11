import { FieldMetadataType } from '@/types';

import { CANDIDATE_BOOLEAN_FLAG_KEYS } from '../../arx/candidateFlags';
import { OUTREACH_DRAFT_TEMPLATE_KEYS } from '../../arx/outreachDraftTemplates';
import { getKnownRawJsonPathKeysForField } from './getKnownRawJsonPathKeysForField';
import { isRawJsonNumericPathKey } from './isRawJsonNumericPathKey';

const CANDIDATE_BOOLEAN_FLAG_KEY_SET = new Set<string>(
  CANDIDATE_BOOLEAN_FLAG_KEYS,
);

// Each draft template key holds a WorkflowAttachment[] (the files uploaded in
// Setup → Draft messages), so the send step's `files` binding is an array.
const OUTREACH_DRAFT_ATTACHMENT_KEY_SET = new Set<string>(
  OUTREACH_DRAFT_TEMPLATE_KEYS,
);

const OUTREACH_SENDER_PROFILE_ARRAY_KEYS = new Set<string>([
  'targetTitles',
  'locations',
  'collateralFiles',
]);

// Leaf type published in workflow output schemas for known RAW_JSON paths.
// CRM record filters still treat the parent as RAW_JSON + path; workflows need
// BOOLEAN so gate filters get True/False operands instead of Contains.
export const getKnownRawJsonPathLeafType = ({
  fieldName,
  pathKey,
}: {
  fieldName: string;
  pathKey: string;
}): FieldMetadataType | undefined => {
  const knownPaths = getKnownRawJsonPathKeysForField(fieldName);

  if (!knownPaths?.includes(pathKey)) {
    return undefined;
  }

  if (fieldName === 'candidateFlags') {
    if (CANDIDATE_BOOLEAN_FLAG_KEY_SET.has(pathKey)) {
      return FieldMetadataType.BOOLEAN;
    }

    return FieldMetadataType.TEXT;
  }

  if (
    fieldName === 'outreachDraftAttachments' &&
    OUTREACH_DRAFT_ATTACHMENT_KEY_SET.has(pathKey)
  ) {
    return FieldMetadataType.ARRAY;
  }

  if (
    fieldName === 'outreachSenderProfile' &&
    OUTREACH_SENDER_PROFILE_ARRAY_KEYS.has(pathKey)
  ) {
    return FieldMetadataType.ARRAY;
  }

  if (isRawJsonNumericPathKey(pathKey)) {
    return FieldMetadataType.NUMBER;
  }

  return FieldMetadataType.TEXT;
};
