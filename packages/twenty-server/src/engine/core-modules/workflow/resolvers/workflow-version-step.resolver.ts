import { UseFilters, UseGuards, UsePipes } from '@nestjs/common';
import { Args, Mutation, Query } from '@nestjs/graphql';

import { PermissionFlagType } from 'twenty-shared/constants';

import { CoreResolver } from 'src/engine/api/graphql/graphql-config/decorators/core-resolver.decorator';
import { UUIDScalarType } from 'src/engine/api/graphql/workspace-schema-builder/graphql-types/scalars';
import { PreventNestToAutoLogGraphqlErrorsFilter } from 'src/engine/core-modules/graphql/filters/prevent-nest-to-auto-log-graphql-errors.filter';
import { ResolverValidationPipe } from 'src/engine/core-modules/graphql/pipes/resolver-validation.pipe';
import { HttpTool } from 'src/engine/core-modules/tool/tools/http-tool/http-tool';
import { CreateWorkflowVersionStepInput } from 'src/engine/core-modules/workflow/dtos/create-workflow-version-step.input';
import { DeleteWorkflowVersionStepInput } from 'src/engine/core-modules/workflow/dtos/delete-workflow-version-step.input';
import { DuplicateWorkflowVersionStepInput } from 'src/engine/core-modules/workflow/dtos/duplicate-workflow-version-step.input';
import { SubmitFormStepInput } from 'src/engine/core-modules/workflow/dtos/submit-form-step.input';
import { TestAiAgentDTO } from 'src/engine/core-modules/workflow/dtos/test-ai-agent.dto';
import { TestAiAgentInput } from 'src/engine/core-modules/workflow/dtos/test-ai-agent.input';
import { TestHttpRequestInput } from 'src/engine/core-modules/workflow/dtos/test-http-request.input';
import { TestHttpRequestDTO } from 'src/engine/core-modules/workflow/dtos/test-http-request.dto';
import { TestWorkflowAiFilteringDTO } from 'src/engine/core-modules/workflow/dtos/test-workflow-ai-filtering.dto';
import { TestWorkflowAiFilteringInput } from 'src/engine/core-modules/workflow/dtos/test-workflow-ai-filtering.input';
import { TestWorkflowFormNotifyInput } from 'src/engine/core-modules/workflow/dtos/test-workflow-form-notify.input';
import { TestWorkflowFormNotifyDTO } from 'src/engine/core-modules/workflow/dtos/test-workflow-form-notify.dto';
import { TestWorkflowSendActionDTO } from 'src/engine/core-modules/workflow/dtos/test-workflow-send-action.dto';
import { TestWorkflowSendActionInput } from 'src/engine/core-modules/workflow/dtos/test-workflow-send-action.input';
import { WorkflowFormNotifyTestService } from 'src/engine/core-modules/arx-chat/services/workflow-approval/workflow-form-notify-test.service';
import { WorkflowAiAgentTestService } from 'src/engine/core-modules/workflow/services/workflow-ai-agent-test.service';
import { WorkflowAiFilteringTestService } from 'src/engine/core-modules/workflow/services/workflow-ai-filtering-test.service';
import { WorkflowSendActionTestService } from 'src/engine/core-modules/workflow/services/workflow-send-action-test.service';
import { UpdateWorkflowRunStepInput } from 'src/engine/core-modules/workflow/dtos/update-workflow-run-step.input';
import { UpdateWorkflowVersionStepInput } from 'src/engine/core-modules/workflow/dtos/update-workflow-version-step.input';
import { UpdateWorkflowVersionTriggerInput } from 'src/engine/core-modules/workflow/dtos/update-workflow-version-trigger.input';
import { WorkflowActionDTO } from 'src/engine/core-modules/workflow/dtos/workflow-action.dto';
import { WorkflowVersionStepChangesDTO } from 'src/engine/core-modules/workflow/dtos/workflow-version-step-changes.dto';
import { WorkflowVersionTriggerDTO } from 'src/engine/core-modules/workflow/dtos/workflow-version-trigger.dto';
import { WorkflowVersionStepGraphqlApiExceptionFilter } from 'src/engine/core-modules/workflow/filters/workflow-version-step-graphql-api-exception.filter';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AuthWorkspace } from 'src/engine/decorators/auth/auth-workspace.decorator';
import { SettingsPermissionGuard } from 'src/engine/guards/settings-permission.guard';
import { UserAuthGuard } from 'src/engine/guards/user-auth.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';
import { ConnectedAccountMetadataService } from 'src/engine/metadata-modules/connected-account/connected-account-metadata.service';
import { ConnectedAccountHandleDTO } from 'src/engine/metadata-modules/connected-account/dtos/connected-account-handle.dto';
import { PermissionsGraphqlApiExceptionFilter } from 'src/engine/metadata-modules/permissions/utils/permissions-graphql-api-exception.filter';
import { WorkflowVersionStepWorkspaceService } from 'src/modules/workflow/workflow-builder/workflow-version-step/workflow-version-step.workspace-service';
import { WorkflowRunWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run.workspace-service';
import { WorkflowRunnerWorkspaceService } from 'src/modules/workflow/workflow-runner/workspace-services/workflow-runner.workspace-service';

@CoreResolver()
@UsePipes(ResolverValidationPipe)
@UseGuards(
  WorkspaceAuthGuard,
  UserAuthGuard,
  SettingsPermissionGuard(PermissionFlagType.WORKFLOWS),
)
@UseFilters(
  PermissionsGraphqlApiExceptionFilter,
  PreventNestToAutoLogGraphqlErrorsFilter,
  WorkflowVersionStepGraphqlApiExceptionFilter,
)
export class WorkflowVersionStepResolver {
  constructor(
    private readonly workflowVersionStepWorkspaceService: WorkflowVersionStepWorkspaceService,
    private readonly workflowRunnerWorkspaceService: WorkflowRunnerWorkspaceService,
    private readonly workflowRunWorkspaceService: WorkflowRunWorkspaceService,
    private readonly httpTool: HttpTool,
    private readonly connectedAccountMetadataService: ConnectedAccountMetadataService,
    private readonly workflowFormNotifyTestService: WorkflowFormNotifyTestService,
    private readonly workflowAiAgentTestService: WorkflowAiAgentTestService,
    private readonly workflowAiFilteringTestService: WorkflowAiFilteringTestService,
    private readonly workflowSendActionTestService: WorkflowSendActionTestService,
  ) {}

  // Related to https://github.com/twentyhq/private-issues/issues/478
  @Query(() => ConnectedAccountHandleDTO, { nullable: true })
  async workflowStepConnectedAccountHandle(
    @Args('connectedAccountId', { type: () => UUIDScalarType }) id: string,
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
  ): Promise<ConnectedAccountHandleDTO | null> {
    const account = await this.connectedAccountMetadataService.findById({
      id,
      workspaceId,
    });

    if (!account) {
      return null;
    }

    return {
      id: account.id,
      handle: account.handle,
      provider: account.provider,
    };
  }

  @Mutation(() => WorkflowVersionStepChangesDTO)
  async createWorkflowVersionStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    input: CreateWorkflowVersionStepInput,
  ): Promise<WorkflowVersionStepChangesDTO> {
    return this.workflowVersionStepWorkspaceService.createWorkflowVersionStep({
      workspaceId,
      input,
    });
  }

  @Mutation(() => WorkflowActionDTO)
  async updateWorkflowVersionStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { step, workflowVersionId }: UpdateWorkflowVersionStepInput,
  ): Promise<WorkflowActionDTO> {
    return this.workflowVersionStepWorkspaceService.updateWorkflowVersionStep({
      workspaceId,
      workflowVersionId,
      step,
    });
  }

  @Mutation(() => WorkflowVersionTriggerDTO)
  async updateWorkflowVersionTrigger(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { trigger, workflowVersionId }: UpdateWorkflowVersionTriggerInput,
  ): Promise<WorkflowVersionTriggerDTO> {
    return this.workflowVersionStepWorkspaceService.updateWorkflowVersionTrigger(
      {
        workspaceId,
        workflowVersionId,
        trigger,
      },
    );
  }

  @Mutation(() => WorkflowVersionStepChangesDTO)
  async deleteWorkflowVersionStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { stepId, workflowVersionId }: DeleteWorkflowVersionStepInput,
  ): Promise<WorkflowVersionStepChangesDTO> {
    return this.workflowVersionStepWorkspaceService.deleteWorkflowVersionStep({
      workspaceId,
      workflowVersionId,
      stepIdToDelete: stepId,
    });
  }

  @Mutation(() => Boolean)
  async submitFormStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { stepId, workflowRunId, response }: SubmitFormStepInput,
  ) {
    await this.workflowRunnerWorkspaceService.submitFormStep({
      workspaceId,
      stepId,
      workflowRunId,
      response,
    });

    return true;
  }

  @Mutation(() => WorkflowActionDTO)
  async updateWorkflowRunStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { workflowRunId, step }: UpdateWorkflowRunStepInput,
  ): Promise<WorkflowActionDTO> {
    await this.workflowRunWorkspaceService.updateWorkflowRunStep({
      workspaceId,
      workflowRunId,
      step,
    });

    return step;
  }

  @Mutation(() => WorkflowVersionStepChangesDTO)
  async duplicateWorkflowVersionStep(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input')
    { stepId, workflowVersionId }: DuplicateWorkflowVersionStepInput,
  ): Promise<WorkflowVersionStepChangesDTO> {
    return this.workflowVersionStepWorkspaceService.duplicateWorkflowVersionStep(
      {
        workspaceId,
        workflowVersionId,
        stepId,
      },
    );
  }

  @Mutation(() => TestAiAgentDTO)
  async testAiAgent(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Args('input') input: TestAiAgentInput,
  ): Promise<TestAiAgentDTO> {
    return this.workflowAiAgentTestService.test({
      workspaceId: workspace.id,
      agentId: input.agentId,
      prompt: input.prompt,
      candidateId: input.candidateId,
      workflowVersionId: input.workflowVersionId,
      stepId: input.stepId,
      outputValidation: input.outputValidation,
    });
  }

  @Mutation(() => TestWorkflowAiFilteringDTO)
  async testWorkflowAiFiltering(
    @AuthWorkspace() { id: workspaceId }: WorkspaceEntity,
    @Args('input') input: TestWorkflowAiFilteringInput,
  ): Promise<TestWorkflowAiFilteringDTO> {
    return this.workflowAiFilteringTestService.test({
      workspaceId,
      prompt: input.prompt,
      selectedModel: input.selectedModel,
      name: input.name,
      selectedMetadataFields: input.selectedMetadataFields,
      includeResume: input.includeResume,
      fields: input.fields,
      candidates: input.candidates,
    });
  }

  @Mutation(() => TestHttpRequestDTO)
  async testHttpRequest(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Args('input')
    { url, method, headers, body }: TestHttpRequestInput,
  ): Promise<TestHttpRequestDTO> {
    return this.httpTool.execute(
      {
        url,
        method,
        headers,
        body,
      },
      { workspaceId: workspace.id },
    );
  }

  @Mutation(() => TestWorkflowFormNotifyDTO)
  async testWorkflowFormNotify(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Args('input') input: TestWorkflowFormNotifyInput,
  ): Promise<TestWorkflowFormNotifyDTO> {
    return this.workflowFormNotifyTestService.startTest({
      workspaceId: workspace.id,
      stepId: input.stepId,
      fields: input.fields,
      notifyOnPending: input.notifyOnPending,
      variableValues: input.variableValues ?? {},
    });
  }

  @Mutation(() => TestWorkflowSendActionDTO)
  async testWorkflowSendAction(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Args('input') input: TestWorkflowSendActionInput,
  ): Promise<TestWorkflowSendActionDTO> {
    return this.workflowSendActionTestService.test({
      workspaceId: workspace.id,
      input,
    });
  }

  @Query(() => TestWorkflowFormNotifyDTO)
  async workflowFormNotifyTest(
    @AuthWorkspace() workspace: WorkspaceEntity,
    @Args('testId', { type: () => UUIDScalarType }) testId: string,
  ): Promise<TestWorkflowFormNotifyDTO> {
    return this.workflowFormNotifyTestService.getTest({
      workspaceId: workspace.id,
      testId,
    });
  }
}
