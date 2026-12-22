import { Command } from 'nest-commander';
import { isDefined } from 'twenty-shared/utils';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { ApplicationService } from 'src/engine/core-modules/application/application.service';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { WorkspaceCacheService } from 'src/engine/workspace-cache/services/workspace-cache.service';
import { ARXENA_STANDARD_COMMAND_MENU_ITEMS } from 'src/engine/workspace-manager/twenty-standard-application/constants/arxena-standard-command-menu-item.constant';
import { computeTwentyStandardApplicationAllFlatEntityMaps } from 'src/engine/workspace-manager/twenty-standard-application/utils/twenty-standard-application-all-flat-entity-maps.constant';
import { WorkspaceMigrationValidateBuildAndRunService } from 'src/engine/workspace-manager/workspace-migration/services/workspace-migration-validate-build-and-run-service';

const JUDGE_SELECTED_COMMAND_MENU_ITEM_UNIVERSAL_IDENTIFIERS = [
  ARXENA_STANDARD_COMMAND_MENU_ITEMS.arxJudgeSelectedPerson.universalIdentifier,
];

@RegisteredWorkspaceCommand('2.25.0', 1797600000001)
@Command({
  name: 'upgrade:2-25:add-judge-selected-command-menu-item',
  description: 'Add the Judge selected command menu item for the People tab',
})
export class AddJudgeSelectedCommandMenuItemCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly applicationService: ApplicationService,
    private readonly workspaceMigrationValidateBuildAndRunService: WorkspaceMigrationValidateBuildAndRunService,
    private readonly workspaceCacheService: WorkspaceCacheService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Checking Judge selected commands for workspace ${workspaceId}`,
    );

    const { twentyStandardFlatApplication } =
      await this.applicationService.findWorkspaceTwentyStandardAndCustomApplicationOrThrow(
        { workspaceId },
      );

    const { flatCommandMenuItemMaps: existingFlatCommandMenuItemMaps } =
      await this.workspaceCacheService.getOrRecompute(workspaceId, [
        'flatCommandMenuItemMaps',
      ]);

    const { allFlatEntityMaps: standardAllFlatEntityMaps } =
      computeTwentyStandardApplicationAllFlatEntityMaps({
        now: new Date().toISOString(),
        workspaceId,
        twentyStandardApplicationId: twentyStandardFlatApplication.id,
      });

    const standardItems = JUDGE_SELECTED_COMMAND_MENU_ITEM_UNIVERSAL_IDENTIFIERS.map(
      (universalIdentifier) =>
        standardAllFlatEntityMaps.flatCommandMenuItemMaps.byUniversalIdentifier[
          universalIdentifier
        ],
    ).filter(isDefined);

    const itemsToCreate = standardItems.filter(
      (standardItem) =>
        !isDefined(
          existingFlatCommandMenuItemMaps.byUniversalIdentifier[
            standardItem.universalIdentifier
          ],
        ),
    );

    // The item first shipped scoped to Person; the outreach People tab sets the
    // candidate object in the context store, so re-sync availability in place
    const itemsToUpdate = standardItems
      .map((standardItem) => {
        const existingItem =
          existingFlatCommandMenuItemMaps.byUniversalIdentifier[
            standardItem.universalIdentifier
          ];

        if (
          !isDefined(existingItem) ||
          (existingItem.conditionalAvailabilityExpression ===
            standardItem.conditionalAvailabilityExpression &&
            existingItem.availabilityObjectMetadataId ===
              standardItem.availabilityObjectMetadataId)
        ) {
          return undefined;
        }

        return {
          ...existingItem,
          conditionalAvailabilityExpression:
            standardItem.conditionalAvailabilityExpression,
          availabilityObjectMetadataId:
            standardItem.availabilityObjectMetadataId,
          availabilityObjectMetadataUniversalIdentifier:
            standardItem.availabilityObjectMetadataUniversalIdentifier,
          updatedAt: new Date().toISOString(),
        };
      })
      .filter(isDefined);

    if (itemsToCreate.length === 0 && itemsToUpdate.length === 0) {
      this.logger.log(
        `Judge selected commands already up to date for workspace ${workspaceId}, skipping`,
      );

      return;
    }

    this.logger.log(
      `${isDryRun ? '[DRY RUN] Would create' : 'Creating'} ${itemsToCreate.length} and ${isDryRun ? 'update' : 'updating'} ${itemsToUpdate.length} Judge selected command menu item(s) for workspace ${workspaceId}`,
    );

    if (isDryRun) {
      return;
    }

    const validateAndBuildResult =
      await this.workspaceMigrationValidateBuildAndRunService.validateBuildAndRunLegacyWorkspaceMigration(
        {
          allFlatEntityOperationByMetadataName: {
            commandMenuItem: {
              flatEntityToCreate: itemsToCreate,
              flatEntityToDelete: [],
              flatEntityToUpdate: itemsToUpdate,
            },
          },
          workspaceId,
          // Standard command menu items are system-owned; without a system
          // build the validator rejects direct updates
          isSystemBuild: true,
          applicationUniversalIdentifier:
            twentyStandardFlatApplication.universalIdentifier,
        },
      );

    if (validateAndBuildResult.status === 'fail') {
      this.logger.error(
        `Failed to add Judge selected commands:\n${JSON.stringify(validateAndBuildResult, null, 2)}`,
      );

      throw new Error(
        `Failed to add Judge selected commands for workspace ${workspaceId}`,
      );
    }

    this.logger.log(
      `Successfully created ${itemsToCreate.length} and updated ${itemsToUpdate.length} Judge selected command(s) for workspace ${workspaceId}`,
    );
  }
}
