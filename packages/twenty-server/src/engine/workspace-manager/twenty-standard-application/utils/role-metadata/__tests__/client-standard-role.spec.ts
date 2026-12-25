import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';
import { computeTwentyStandardApplicationAllFlatEntityMaps } from 'src/engine/workspace-manager/twenty-standard-application/utils/twenty-standard-application-all-flat-entity-maps.constant';

describe('Client standard role', () => {
  it('ships with every new workspace, with no access and no way to widen it', () => {
    const { allFlatEntityMaps } =
      computeTwentyStandardApplicationAllFlatEntityMaps({
        now: '2026-12-25T00:00:00.000Z',
        workspaceId: '11111111-1111-4111-8111-111111111111',
        twentyStandardApplicationId: '22222222-2222-4222-8222-222222222222',
      });

    expect(
      allFlatEntityMaps.flatRoleMaps.byUniversalIdentifier[
        STANDARD_ROLE.client.universalIdentifier
      ],
    ).toMatchObject({
      label: 'Client',
      isEditable: false,
      canReadAllObjectRecords: false,
      canUpdateAllObjectRecords: false,
      canSoftDeleteAllObjectRecords: false,
      canDestroyAllObjectRecords: false,
      canUpdateAllSettings: false,
      canAccessAllTools: false,
    });
  });
});
