import { FieldMetadataType } from '@/types';
import { getKnownRawJsonPathKeysForField } from '@/utils/fieldMetadata/getKnownRawJsonPathKeysForField';
import { getKnownRawJsonPathLeafType } from '@/utils/fieldMetadata/getKnownRawJsonPathLeafType';

describe('getKnownRawJsonPathKeysForField / getKnownRawJsonPathLeafType', () => {
  it('exposes candidateFlags startOutreach and stopOutreach as BOOLEAN leaves', () => {
    expect(getKnownRawJsonPathKeysForField('candidateFlags')).toEqual(
      expect.arrayContaining(['startOutreach', 'stopOutreach', 'startChat']),
    );

    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'candidateFlags',
        pathKey: 'startOutreach',
      }),
    ).toBe(FieldMetadataType.BOOLEAN);

    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'candidateFlags',
        pathKey: 'lastEngagementChatControl',
      }),
    ).toBe(FieldMetadataType.TEXT);
  });

  it('exposes outreachDraftAttachments template keys as ARRAY leaves', () => {
    expect(getKnownRawJsonPathKeysForField('outreachDraftAttachments')).toEqual(
      expect.arrayContaining([
        'connectionNote',
        'firstMessage',
        'followUp1',
        'followUp2',
        'followUp3',
      ]),
    );

    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'outreachDraftAttachments',
        pathKey: 'followUp1',
      }),
    ).toBe(FieldMetadataType.ARRAY);
  });

  it('exposes outreachSenderProfile brief as TEXT and lists as ARRAY', () => {
    expect(getKnownRawJsonPathKeysForField('outreachSenderProfile')).toEqual(
      expect.arrayContaining(['brief', 'targetTitles', 'locations']),
    );

    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'outreachSenderProfile',
        pathKey: 'brief',
      }),
    ).toBe(FieldMetadataType.TEXT);

    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'outreachSenderProfile',
        pathKey: 'targetTitles',
      }),
    ).toBe(FieldMetadataType.ARRAY);
  });

  it('returns undefined for unknown fields or paths', () => {
    expect(getKnownRawJsonPathKeysForField('customPayload')).toBeUndefined();
    expect(
      getKnownRawJsonPathLeafType({
        fieldName: 'candidateFlags',
        pathKey: 'notARealFlag',
      }),
    ).toBeUndefined();
  });
});
