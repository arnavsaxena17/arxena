import {
  carryCrmPersonIdOntoDraft,
  readCrmPersonId,
} from 'src/engine/core-modules/candidate-sourcing/utils/crm-person-id.util';

const PERSON_ID = '9186fcca-7bd4-48e0-81d6-1eef6136260a';

describe('crm person id', () => {
  it('should carry the Person an upload row names', () => {
    expect(
      readCrmPersonId(
        carryCrmPersonIdOntoDraft({}, { peopleId: ` ${PERSON_ID} ` }),
      ),
    ).toBe(PERSON_ID);
  });

  it.each([{ peopleId: 'ACoAAA123' }, { peopleId: '' }, {}, null])(
    'should ignore a row that names no CRM Person: %j',
    (row) => {
      expect(readCrmPersonId(carryCrmPersonIdOntoDraft({}, row))).toBeNull();
    },
  );
});
