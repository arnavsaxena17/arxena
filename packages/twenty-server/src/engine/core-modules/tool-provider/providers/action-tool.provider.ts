import { Injectable } from '@nestjs/common';

import {
  ImportOutreachSpreadsheetTool,
  InspectOutreachSpreadsheetTool,
} from 'src/engine/core-modules/tool/tools/outreach-spreadsheet-import-tool/outreach-spreadsheet-import-tool';
import { PermissionFlagType } from 'twenty-shared/constants';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { I18nService } from 'src/engine/core-modules/i18n/i18n.service';
import {
  ACTION_TOOL_LABELS,
  type ActionToolId,
} from 'src/engine/core-modules/tool-provider/constants/action-tool-label.constant';
import { type GenerateDescriptorOptions } from 'src/engine/core-modules/tool-provider/interfaces/generate-descriptor-options.type';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolProvider } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider.interface';
import { type ActionToolLabel } from 'src/engine/core-modules/tool-provider/types/action-tool-label.type';
import { humanizeToolName } from 'src/engine/core-modules/tool-provider/utils/tool-set-to-descriptors.util';
import { translateToolLabel } from 'src/engine/core-modules/tool-provider/utils/translate-tool-label.util';

import { CodeInterpreterService } from 'src/engine/core-modules/code-interpreter/code-interpreter.service';
import { ComputerService } from 'src/engine/core-modules/computer/computer.service';
import { toToolJsonSchema } from 'src/engine/core-modules/record-crud/utils/to-tool-json-schema.util';
import { type ToolDescriptor } from 'src/engine/core-modules/tool-provider/types/tool-descriptor.type';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { CreateCalendarEventTool } from 'src/engine/core-modules/tool/tools/calendar-tool/create-calendar-event-tool';
import { CodeInterpreterTool } from 'src/engine/core-modules/tool/tools/code-interpreter-tool/code-interpreter-tool';
import { ComputerTool } from 'src/engine/core-modules/tool/tools/computer-tool/computer-tool';
import { DeleteCredentialTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/delete-credential-tool';
import { CheckNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/check-naukri-mfa-login.tool';
import { StartNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/start-naukri-mfa-login.tool';
import { ListCredentialsTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/list-credentials-tool';
import { RequestCredentialTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/request-credential-tool';
import { DraftEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/draft-email-tool';
import { SendEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/send-email-tool';
import { FetchProfilesTool } from 'src/engine/core-modules/tool/tools/fetch-profiles-tool/fetch-profiles-tool';
import { FindPeopleByCompanyTool } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-by-company-tool';
import { HighlightOrgChartTool } from 'src/engine/core-modules/tool/tools/highlight-org-chart-tool/highlight-org-chart-tool';
import { HttpTool } from 'src/engine/core-modules/tool/tools/http-tool/http-tool';
import { NavigateAppTool } from 'src/engine/core-modules/tool/tools/navigate-tool/navigate-app-tool';
import { ExtractJsonPathsTool } from 'src/engine/core-modules/tool/tools/output-navigation-tool/extract-json-paths-tool';
import { SearchOutputTool } from 'src/engine/core-modules/tool/tools/output-navigation-tool/search-output-tool';
import {
  ApplyOutreachTableViewTool,
  CancelOutreachAiColumnRunTool,
  GenerateOutreachTableViewTool,
  GetOutreachAiColumnRunStatusTool,
  GetOutreachTabTool,
  PreviewOutreachAiColumnTool,
  ReadProjectCompaniesTool,
  ReadProjectPeopleTool,
  RemoveOutreachAiColumnTool,
  RunOutreachAiColumnTool,
} from 'src/engine/core-modules/tool/tools/outreach-ai-column-tool/outreach-ai-column-tools';
import { PreviewSampleMessageColumnTool } from 'src/engine/core-modules/tool/tools/outreach-sample-message-tool/preview-sample-message-column-tool';
import { SaveCompaniesToCrmTool } from 'src/engine/core-modules/tool/tools/outreach-save-companies-to-crm-tool/save-companies-to-crm-tool';
import { SavePeopleToCrmTool } from 'src/engine/core-modules/tool/tools/outreach-save-people-to-crm-tool/save-people-to-crm-tool';
import { SaveNaukriProfileTool } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/save-naukri-profile-tool';
import { StartOutreachTool } from 'src/engine/core-modules/tool/tools/outreach-start-tool/start-outreach-tool';
import { GetProjectCostsTool } from 'src/engine/core-modules/tool/tools/project-costs-tool/get-project-costs-tool';
import { ResolveLinkedinUrlTool } from 'src/engine/core-modules/tool/tools/resolve-linkedin-url-tool/resolve-linkedin-url-tool';
import { SearchHelpCenterTool } from 'src/engine/core-modules/tool/tools/search-help-center-tool/search-help-center-tool';
import { SendFilesTool } from 'src/engine/core-modules/tool/tools/send-files-tool/send-files-tool';
import { GetSourcingLedgerTool } from 'src/engine/core-modules/tool/tools/sourcing-ledger-tool/get-sourcing-ledger-tool';
import { MapTargetSeatsTool } from 'src/engine/core-modules/sourcing/target-hunt/map-target-seats.tool';
import { MergeProjectPeopleTool } from 'src/engine/core-modules/sourcing/merge-projects/merge-project-people.tool';
import { RejudgeProjectPeopleTool } from 'src/engine/core-modules/sourcing/rejudge/rejudge-project-people.tool';
import { OpenPassedProfilesTool } from 'src/engine/core-modules/sourcing/enrich/open-passed-profiles.tool';
import { SourcingSearchToolsService } from 'src/engine/core-modules/sourcing/search-tools/sourcing-search-tools.service';
import { WriteLinkedinUrlTool } from 'src/engine/core-modules/tool/tools/write-linkedin-url-tool/write-linkedin-url-tool';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';
import { TwentyConfigService } from 'src/engine/core-modules/twenty-config/twenty-config.service';
import { PermissionsService } from 'src/engine/metadata-modules/permissions/permissions.service';
import { ToolCategory } from 'twenty-shared/ai';

@Injectable()
export class ActionToolProvider implements ToolProvider {
  readonly category = ToolCategory.ACTION;

  private readonly toolMap: Map<string, Tool>;

  constructor(
    private readonly httpTool: HttpTool,
    private readonly sendEmailTool: SendEmailTool,
    private readonly draftEmailTool: DraftEmailTool,
    private readonly createCalendarEventTool: CreateCalendarEventTool,
    private readonly searchHelpCenterTool: SearchHelpCenterTool,
    private readonly codeInterpreterTool: CodeInterpreterTool,
    private readonly sendFilesTool: SendFilesTool,
    private readonly navigateAppTool: NavigateAppTool,
    private readonly highlightOrgChartTool: HighlightOrgChartTool,
    private readonly inspectOutreachSpreadsheetTool: InspectOutreachSpreadsheetTool,
    private readonly importOutreachSpreadsheetTool: ImportOutreachSpreadsheetTool,
    private readonly saveCompaniesToCrmTool: SaveCompaniesToCrmTool,
    private readonly savePeopleToCrmTool: SavePeopleToCrmTool,
    private readonly saveNaukriProfileTool: SaveNaukriProfileTool,
    private readonly startOutreachTool: StartOutreachTool,
    private readonly findPeopleByCompanyTool: FindPeopleByCompanyTool,
    private readonly twentyConfigService: TwentyConfigService,
    private readonly fetchProfilesTool: FetchProfilesTool,
    private readonly resolveLinkedinUrlTool: ResolveLinkedinUrlTool,
    private readonly writeLinkedinUrlTool: WriteLinkedinUrlTool,
    private readonly getProjectCostsTool: GetProjectCostsTool,
    private readonly getSourcingLedgerTool: GetSourcingLedgerTool,
    private readonly sourcingSearchToolsService: SourcingSearchToolsService,
    private readonly openPassedProfilesTool: OpenPassedProfilesTool,
    private readonly rejudgeProjectPeopleTool: RejudgeProjectPeopleTool,
    private readonly mergeProjectPeopleTool: MergeProjectPeopleTool,
    private readonly mapTargetSeatsTool: MapTargetSeatsTool,
    private readonly getOutreachTabTool: GetOutreachTabTool,
    private readonly readProjectPeopleTool: ReadProjectPeopleTool,
    private readonly readProjectCompaniesTool: ReadProjectCompaniesTool,
    private readonly previewOutreachAiColumnTool: PreviewOutreachAiColumnTool,
    private readonly runOutreachAiColumnTool: RunOutreachAiColumnTool,
    private readonly getOutreachAiColumnRunStatusTool: GetOutreachAiColumnRunStatusTool,
    private readonly cancelOutreachAiColumnRunTool: CancelOutreachAiColumnRunTool,
    private readonly removeOutreachAiColumnTool: RemoveOutreachAiColumnTool,
    private readonly previewSampleMessageColumnTool: PreviewSampleMessageColumnTool,
    private readonly generateOutreachTableViewTool: GenerateOutreachTableViewTool,
    private readonly applyOutreachTableViewTool: ApplyOutreachTableViewTool,
    private readonly extractJsonPathsTool: ExtractJsonPathsTool,
    private readonly searchOutputTool: SearchOutputTool,
    private readonly codeInterpreterService: CodeInterpreterService,
    private readonly computerService: ComputerService,
    private readonly computerTool: ComputerTool,
    private readonly requestCredentialTool: RequestCredentialTool,
    private readonly listCredentialsTool: ListCredentialsTool,
    private readonly deleteCredentialTool: DeleteCredentialTool,
    private readonly startNaukriMfaLoginTool: StartNaukriMfaLoginTool,
    private readonly checkNaukriMfaLoginTool: CheckNaukriMfaLoginTool,
    private readonly permissionsService: PermissionsService,
    private readonly i18nService: I18nService,
  ) {
    this.toolMap = new Map<string, Tool>([
      ['http_request', this.httpTool],
      ['send_email', this.sendEmailTool],
      ['draft_email', this.draftEmailTool],
      ['create_calendar_event', this.createCalendarEventTool],
      ['search_help_center', this.searchHelpCenterTool],
      ['code_interpreter', this.codeInterpreterTool],
      ['send_files', this.sendFilesTool],
      ['navigate_app', this.navigateAppTool],
      ['highlight_org_chart', this.highlightOrgChartTool],
      ['inspect_outreach_spreadsheet', this.inspectOutreachSpreadsheetTool],
      ['import_outreach_spreadsheet', this.importOutreachSpreadsheetTool],
      ['save_companies_to_crm', this.saveCompaniesToCrmTool],
      ['save_people_to_crm', this.savePeopleToCrmTool],
      ['save_naukri_profile', this.saveNaukriProfileTool],
      ['start_outreach', this.startOutreachTool],
      ['find_people_by_company', this.findPeopleByCompanyTool],
      ['fetch_linkedin_profiles', this.fetchProfilesTool],
      ['resolve_linkedin_url', this.resolveLinkedinUrlTool],
      ['write_linkedin_url', this.writeLinkedinUrlTool],
      ['get_project_costs', this.getProjectCostsTool],
      ['get_sourcing_ledger', this.getSourcingLedgerTool],
      ...this.sourcingSearchToolsService.listConfigured(),
      ['open_passed_profiles', this.openPassedProfilesTool],
      ['rejudge_project_people', this.rejudgeProjectPeopleTool],
      ['merge_project_people', this.mergeProjectPeopleTool],
      ['map_target_seats', this.mapTargetSeatsTool],
      ['read_project_people', this.readProjectPeopleTool],
      ['read_project_companies', this.readProjectCompaniesTool],
      ['preview_ai_column', this.previewOutreachAiColumnTool],
      ['run_ai_column', this.runOutreachAiColumnTool],
      ['get_ai_column_run_status', this.getOutreachAiColumnRunStatusTool],
      ['cancel_ai_column_run', this.cancelOutreachAiColumnRunTool],
      ['remove_ai_column', this.removeOutreachAiColumnTool],
      ['preview_sample_message_column', this.previewSampleMessageColumnTool],
      ['generate_table_view', this.generateOutreachTableViewTool],
      ['apply_table_view', this.applyOutreachTableViewTool],
      ['extract_json_paths', this.extractJsonPathsTool],
      ['search_output', this.searchOutputTool],
      ['computer', this.computerTool],
      ['request_credential', this.requestCredentialTool],
      ['list_credentials', this.listCredentialsTool],
      ['delete_credential', this.deleteCredentialTool],
      ['start_naukri_mfa_login', this.startNaukriMfaLoginTool],
      ['check_naukri_mfa_login', this.checkNaukriMfaLoginTool],
    ]);
  }

  async isAvailable(_context: ToolProviderContext): Promise<boolean> {
    return true;
  }

  async generateDescriptors(
    context: ToolProviderContext,
    options?: GenerateDescriptorOptions,
  ): Promise<(ToolIndexEntry | ToolDescriptor)[]> {
    const includeSchemas = options?.includeSchemas ?? true;
    const descriptors: (ToolIndexEntry | ToolDescriptor)[] = [];

    const hasHttpPermission = await this.permissionsService.hasToolPermission(
      context.rolePermissionConfig,
      context.workspaceId,
      PermissionFlagType.HTTP_REQUEST_TOOL,
    );

    if (hasHttpPermission) {
      descriptors.push(
        this.buildDescriptor(
          'http_request',
          this.httpTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    const hasEmailPermission = await this.permissionsService.hasToolPermission(
      context.rolePermissionConfig,
      context.workspaceId,
      PermissionFlagType.SEND_EMAIL_TOOL,
    );

    if (hasEmailPermission) {
      descriptors.push(
        this.buildDescriptor(
          'send_email',
          this.sendEmailTool,
          includeSchemas,
          context.locale,
        ),
      );
      descriptors.push(
        this.buildDescriptor(
          'draft_email',
          this.draftEmailTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    const hasCreateCalendarEventPermission =
      await this.permissionsService.hasToolPermission(
        context.rolePermissionConfig,
        context.workspaceId,
        PermissionFlagType.CREATE_CALENDAR_EVENT_TOOL,
      );

    if (hasCreateCalendarEventPermission) {
      descriptors.push(
        this.buildDescriptor(
          'create_calendar_event',
          this.createCalendarEventTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    descriptors.push(
      this.buildDescriptor(
        'search_help_center',
        this.searchHelpCenterTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'navigate_app',
        this.navigateAppTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'highlight_org_chart',
        this.highlightOrgChartTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'inspect_outreach_spreadsheet',
        this.inspectOutreachSpreadsheetTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'import_outreach_spreadsheet',
        this.importOutreachSpreadsheetTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'save_companies_to_crm',
        this.saveCompaniesToCrmTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'save_people_to_crm',
        this.savePeopleToCrmTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'start_outreach',
        this.startOutreachTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'find_people_by_company',
        this.findPeopleByCompanyTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'read_project_people',
        this.readProjectPeopleTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'read_project_companies',
        this.readProjectCompaniesTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'preview_sample_message_column',
        this.previewSampleMessageColumnTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'get_project_costs',
        this.getProjectCostsTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'get_sourcing_ledger',
        this.getSourcingLedgerTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'open_passed_profiles',
        this.openPassedProfilesTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'rejudge_project_people',
        this.rejudgeProjectPeopleTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'merge_project_people',
        this.mergeProjectPeopleTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'map_target_seats',
        this.mapTargetSeatsTool,
        includeSchemas,
        context.locale,
      ),
    );

    for (const [
      toolName,
      searchTool,
    ] of this.sourcingSearchToolsService.listConfigured()) {
      descriptors.push(
        this.buildDescriptor(
          toolName,
          searchTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    descriptors.push(
      this.buildDescriptor(
        'fetch_linkedin_profiles',
        this.fetchProfilesTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'save_naukri_profile',
        this.saveNaukriProfileTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'resolve_linkedin_url',
        this.resolveLinkedinUrlTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'write_linkedin_url',
        this.writeLinkedinUrlTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'preview_ai_column',
        this.previewOutreachAiColumnTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'run_ai_column',
        this.runOutreachAiColumnTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'get_ai_column_run_status',
        this.getOutreachAiColumnRunStatusTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'cancel_ai_column_run',
        this.cancelOutreachAiColumnRunTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'remove_ai_column',
        this.removeOutreachAiColumnTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'generate_table_view',
        this.generateOutreachTableViewTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'apply_table_view',
        this.applyOutreachTableViewTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'extract_json_paths',
        this.extractJsonPathsTool,
        includeSchemas,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'search_output',
        this.searchOutputTool,
        includeSchemas,
      ),
    );

    const hasCodeInterpreterPermission =
      this.codeInterpreterService.isEnabled() &&
      (await this.permissionsService.hasToolPermission(
        context.rolePermissionConfig,
        context.workspaceId,
        PermissionFlagType.CODE_INTERPRETER_TOOL,
      ));

    if (hasCodeInterpreterPermission) {
      descriptors.push(
        this.buildDescriptor(
          'code_interpreter',
          this.codeInterpreterTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    const hasComputerPermission =
      this.computerService.isEnabled() &&
      (await this.permissionsService.hasToolPermission(
        context.rolePermissionConfig,
        context.workspaceId,
        PermissionFlagType.COMPUTER_TOOL,
      ));

    if (hasComputerPermission) {
      descriptors.push(
        this.buildDescriptor(
          'computer',
          this.computerTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    descriptors.push(
      this.buildDescriptor(
        'request_credential',
        this.requestCredentialTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'list_credentials',
        this.listCredentialsTool,
        includeSchemas,
        context.locale,
      ),
    );

    descriptors.push(
      this.buildDescriptor(
        'delete_credential',
        this.deleteCredentialTool,
        includeSchemas,
        context.locale,
      ),
    );

    if (hasComputerPermission) {
      descriptors.push(
        this.buildDescriptor(
          'start_naukri_mfa_login',
          this.startNaukriMfaLoginTool,
          includeSchemas,
          context.locale,
        ),
      );
      descriptors.push(
        this.buildDescriptor(
          'check_naukri_mfa_login',
          this.checkNaukriMfaLoginTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    const hasSendFilesPermission =
      await this.permissionsService.hasToolPermission(
        context.rolePermissionConfig,
        context.workspaceId,
        PermissionFlagType.SEND_FILES_TOOL,
      );

    if (hasSendFilesPermission) {
      descriptors.push(
        this.buildDescriptor(
          'send_files',
          this.sendFilesTool,
          includeSchemas,
          context.locale,
        ),
      );
    }

    return descriptors;
  }

  async executeStaticTool(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolProviderContext,
  ): Promise<ToolOutput> {
    const tool = this.toolMap.get(toolName);

    if (!tool) {
      throw new Error(
        `Unknown action tool "${toolName}" (category: ${this.category})`,
      );
    }

    return tool.execute(args, {
      workspaceId: context.workspaceId,
      roleId: context.roleId,
      workspaceMemberId: context.actorContext?.workspaceMemberId ?? undefined,
      userId: context.userId,
      userWorkspaceId: context.userWorkspaceId,
      threadId: context.threadId,
      turnId: context.turnId,
      projectId: context.projectId,
      onCodeExecutionUpdate: context.onCodeExecutionUpdate,
      onToolProgress: context.onToolProgress,
      toolConfigs: context.toolConfigs,
    });
  }

  private buildDescriptor(
    toolId: string,
    tool: Tool,
    includeSchemas: boolean,
    locale?: ToolProviderContext['locale'],
  ): ToolIndexEntry | ToolDescriptor {
    const labels: ActionToolLabel | undefined =
      ACTION_TOOL_LABELS[toolId as ActionToolId];

    return {
      name: toolId,
      label: isDefined(labels)
        ? translateToolLabel(labels.label, this.i18nService, locale)
        : humanizeToolName(toolId),
      description: tool.description,
      category: ToolCategory.ACTION,
      icon: 'IconPlayerPlay',
      ...(includeSchemas && {
        inputSchema: toToolJsonSchema(tool.inputSchema as z.ZodType),
      }),
      executionRef: { kind: 'static', toolId },
      // A tool that returns media (the computer tool's screenshots) hands the
      // bytes to the model here; without it the model only sees a file URL.
      ...(tool.toModelOutput && {
        toModelOutput: (output: ToolOutput, context: ToolExecutionContext) =>
          tool.toModelOutput!({
            output,
            context,
          }),
      }),
    };
  }
}
