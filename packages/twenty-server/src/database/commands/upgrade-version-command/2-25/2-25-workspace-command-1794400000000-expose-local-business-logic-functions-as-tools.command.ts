import { Command } from 'nest-commander';

import { ProvisionedWorkspaceCommandRunner } from 'src/database/commands/command-runners/provisioned-workspace.command-runner';
import { WorkspaceIteratorService } from 'src/database/commands/command-runners/workspace-iterator.service';
import { type RunOnWorkspaceArgs } from 'src/database/commands/command-runners/workspace.command-runner';
import { RegisteredWorkspaceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-workspace-command.decorator';
import { PrefillLogicFunctionService } from 'src/engine/workspace-manager/standard-objects-prefill-data/services/prefill-logic-function.service';
import { getOutreachLogicFunctionDefinitions } from 'src/engine/workspace-manager/standard-objects-prefill-data/utils/prefill-outreach-logic-functions.util';

// The city-coverage logic functions were seeded with only
// workflowActionTriggerSettings, so LogicFunctionToolProvider never exposed
// them and the sourcing skill's learn_tools call returned notFound. Re-seeding
// adds toolTriggerSettings (app_plan_local_business_city_coverage,
// app_fetch_and_upsert_local_businesses).
@RegisteredWorkspaceCommand('2.25.0', 1794400000000)
@Command({
  name: 'upgrade:2-25:expose-local-business-logic-functions-as-tools',
  description:
    'Add toolTriggerSettings to plan-local-business-city-coverage and fetch-and-upsert-local-businesses so the agent can call them',
})
export class ExposeLocalBusinessLogicFunctionsAsToolsCommand extends ProvisionedWorkspaceCommandRunner {
  constructor(
    protected readonly workspaceIteratorService: WorkspaceIteratorService,
    private readonly prefillLogicFunctionService: PrefillLogicFunctionService,
  ) {
    super(workspaceIteratorService);
  }

  override async runOnWorkspace({
    workspaceId,
    options,
  }: RunOnWorkspaceArgs): Promise<void> {
    const isDryRun = options.dryRun ?? false;

    this.logger.log(
      `${isDryRun ? '[DRY RUN] ' : ''}Exposing local-business logic functions as tools for workspace ${workspaceId}`,
    );

    if (isDryRun) {
      return;
    }

    await this.prefillLogicFunctionService.ensureSeeded({
      workspaceId,
      definitions: getOutreachLogicFunctionDefinitions(workspaceId),
    });
  }
}
