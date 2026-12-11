import { isNonEmptyString } from '@sniptt/guards';
import { type MessagingChannel } from 'twenty-shared/arx';
import { isDefined, isValidUuid, resolveInput } from 'twenty-shared/utils';

import { isAccountRateLimitDeferredError } from 'src/engine/core-modules/account-rate-limit/account-rate-limit-deferred.error';
import {
  runWithAccountRateLimitAcquireScope,
  runWithAccountRateLimitReservation,
} from 'src/engine/core-modules/account-rate-limit/account-rate-limit-reservation.context';
import { getRegisteredAccountRateLimiter } from 'src/engine/core-modules/account-rate-limit/account-rate-limiter.registry';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { OutreachUnipilePacingService } from 'src/engine/core-modules/outreach-command/services/outreach-unipile-pacing.service';
import {
  OutreachMessagePersistService,
  type OutreachTranscriptChannel,
} from 'src/engine/core-modules/outreach-command/services/outreach-message-persist.service';
import { type OutreachCandidateEventKind } from 'src/engine/core-modules/outreach-command/utils/outreach-command-materialize.util';
import {
  resolveOutreachOutboundMessageKind,
  OUTREACH_SEND_WINDOW_PENDING_REASON,
} from 'src/engine/core-modules/outreach-command/utils/outreach-experiment.util';
import { outreachThrottleChannelToLinkedinRateLimitMethod } from 'src/engine/core-modules/outreach-command/utils/outreach-throttle-channel-rate-limit-method.util';
import { type OutreachThrottleChannel } from 'src/engine/core-modules/outreach-command/utils/outreach-throttle.util';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import {
  WorkflowStepExecutorException,
  WorkflowStepExecutorExceptionCode,
} from 'src/modules/workflow/workflow-executor/exceptions/workflow-step-executor.exception';
import { type WorkflowActionInput } from 'src/modules/workflow/workflow-executor/types/workflow-action-input';
import { type WorkflowActionOutput } from 'src/modules/workflow/workflow-executor/types/workflow-action-output.type';
import { findStepOrThrow } from 'src/modules/workflow/workflow-executor/utils/find-step-or-throw.util';
import { deferWorkflowForAccountRateLimit } from 'src/modules/workflow/workflow-executor/utils/defer-workflow-for-account-rate-limit.util';
import {
  type OutreachThrottleCheckResult,
  OUTREACH_PROJECT_PAUSED_PENDING_REASON,
} from 'src/engine/core-modules/outreach-command/services/outreach-throttle.service';
import { ToolBackedWorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/tool-backed/tool-backed.workflow-action';
import { type WorkflowAction } from 'src/modules/workflow/workflow-executor/workflow-actions/types/workflow-action.type';
import { type UnipileMessagingAccountType } from 'src/modules/workflow/workflow-executor/workflow-actions/unipile-messaging/types/unipile-messaging-account-type.type';
import { WorkflowRunStepLogWorkspaceService } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run-step-log.workspace-service';

const extractProviderMessageId = (result: unknown): string | undefined => {
  if (!isDefined(result) || typeof result !== 'object') {
    return undefined;
  }

  const record = result as Record<string, unknown>;
  const nested =
    record.response && typeof record.response === 'object'
      ? (record.response as Record<string, unknown>)
      : undefined;
  const candidates = [
    record.id,
    record.message_id,
    record.messageId,
    nested?.id,
    nested?.message_id,
    nested?.messageId,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && isNonEmptyString(candidate)) {
      return candidate;
    }
  }

  return undefined;
};

type WorkspaceMemberProfileUnipileFields = {
  id: string;
  workspaceMemberId: string;
  linkedinUnipileAccountId: string | null;
  whatsappUnipileAccountId: string | null;
};

type UnipileMessagingActionInputWithMember = ToolInput & {
  workspaceMemberId?: string;
  linkedinProfileId?: unknown;
  linkedinUrl?: unknown;
  skipPacing?: boolean;
  unipileAccountId?: string;
  candidateId?: string;
  phone?: string;
  body?: string;
  message?: string;
};

export abstract class UnipileMessagingWorkflowActionBase<
  TInput extends UnipileMessagingActionInputWithMember,
> extends ToolBackedWorkflowAction<TInput> {
  protected constructor(
    loggerName: string,
    private readonly unipileStepLogService: WorkflowRunStepLogWorkspaceService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly gtmUnipilePacingService: OutreachUnipilePacingService,
    private readonly delayedQueue: MessageQueueService,
    private readonly gtmOutreachMessagePersistService?: OutreachMessagePersistService,
  ) {
    super(loggerName, unipileStepLogService);
  }

  protected abstract getAccountType(): UnipileMessagingAccountType;

  // Lets mock-Unipile workspaces send without a connected account.
  protected async resolveMissingUnipileAccountFallback(
    _workspaceId: string,
  ): Promise<string | undefined> {
    return undefined;
  }

  protected getPacingChannel(): OutreachThrottleChannel | null {
    return null;
  }

  protected getTranscriptChannel(): OutreachTranscriptChannel | null {
    return null;
  }

  // Blank connection notes still need a LINKEDIN chatMessage row.
  protected shouldPersistEmptyOutbound(): boolean {
    return false;
  }

  protected getMaterializeEvent(): OutreachCandidateEventKind | null {
    return null;
  }

  protected getMaterializeMessagingChannel(): MessagingChannel | null {
    return null;
  }

  protected getOutboundMessageKind(_resolvedInput: TInput): string | null {
    return null;
  }

  async execute({
    currentStepId,
    steps,
    context,
    runInfo,
  }: WorkflowActionInput): Promise<WorkflowActionOutput> {
    const step = findStepOrThrow({ stepId: currentStepId, steps });

    this.assertStep(step as WorkflowAction);

    const rawInput = step.settings.input as TInput;
    const preprocessed = await this.preprocessInput(rawInput, context);
    const resolvedInput = await this.postprocessInput(
      resolveInput(preprocessed, context) as TInput,
      runInfo.workspaceId,
    );

    const skipPacing = resolvedInput.skipPacing === true;
    const pacingChannel = this.getPacingChannel();
    const resolvedLinkedinProfileId =
      typeof resolvedInput.linkedinProfileId === 'string'
        ? resolvedInput.linkedinProfileId
        : undefined;
    let pacingProjectId: string | null = null;
    let pacingPatch: Parameters<
      OutreachUnipilePacingService['stampSuccess']
    >[0]['patch'] = {};

    if (!skipPacing && pacingChannel) {
      const check = await this.gtmUnipilePacingService.check({
        workspaceId: runInfo.workspaceId,
        workspaceMemberId: resolvedInput.workspaceMemberId ?? '',
        channel: pacingChannel,
        linkedinProfileId: resolvedLinkedinProfileId,
      });

      pacingProjectId = check.projectId;
      pacingPatch = check.counterPatch;

      if (!check.allowed && check.reason === 'paused') {
        // Park without a Bull retry — resume time is unknown until the
        // operator clicks Resume and we re-kick with delay 0.
        return {
          pendingEvent: true,
          waitMs: 0,
          pendingReason: OUTREACH_PROJECT_PAUSED_PENDING_REASON,
        };
      }

      if (!check.allowed && check.delayMs > 0) {
        const waitMs = await this.resolveStaggeredSendWindowWaitMs({
          check,
          pacingChannel,
          unipileAccountId: resolvedInput.unipileAccountId,
          workflowRunId: runInfo.workflowRunId,
          currentStepId,
        });

        return deferWorkflowForAccountRateLimit({
          delayedQueue: this.delayedQueue,
          waitMs,
          currentStepId,
          workspaceId: runInfo.workspaceId,
          workflowRunId: runInfo.workflowRunId,
          pendingReason:
            check.reason === 'outside_send_window'
              ? OUTREACH_SEND_WINDOW_PENDING_REASON
              : 'outreach_unipile_pacing',
        });
      }
    }

    const startedAt = Date.now();
    let toolOutput;
    try {
      toolOutput = await runWithAccountRateLimitReservation(
        `${runInfo.workflowRunId}:${currentStepId}`,
        () =>
          this.getTool().execute(resolvedInput, {
            workspaceId: runInfo.workspaceId,
          }),
      );
    } catch (error) {
      if (isAccountRateLimitDeferredError(error) && error.waitMs > 0) {
        return deferWorkflowForAccountRateLimit({
          delayedQueue: this.delayedQueue,
          waitMs: error.waitMs,
          currentStepId,
          workspaceId: runInfo.workspaceId,
          workflowRunId: runInfo.workflowRunId,
          method: error.method,
        });
      }

      throw error;
    }
    const durationMs = Date.now() - startedAt;

    // `alreadyDone` means the provider refused a duplicate (e.g. an invitation
    // sent recently). The step's goal is already met, so we report success but
    // skip the transcript row and the pacing stamp — otherwise the dashboard
    // would double-count the send. We still materialize the candidate event so
    // the candidate leaves QUEUED; otherwise the next run retries the same
    // invite and hits the same provider error forever.
    const isAlreadyDone = toolOutput.success && toolOutput.alreadyDone === true;

    if (toolOutput.success) {
      const transcriptChannel = this.getTranscriptChannel();
      const materializeEvent = this.getMaterializeEvent();

      if (
        !isAlreadyDone &&
        isDefined(transcriptChannel) &&
        isDefined(this.gtmOutreachMessagePersistService)
      ) {
        try {
          await this.gtmOutreachMessagePersistService.appendOutbound({
            workspaceId: runInfo.workspaceId,
            channel: transcriptChannel,
            body: resolvedInput.body ?? resolvedInput.message ?? '',
            candidateId: resolvedInput.candidateId,
            linkedinProfileId: resolvedLinkedinProfileId,
            phone: resolvedInput.phone,
            externalMessageId: extractProviderMessageId(toolOutput.result),
            // Prefer explicit getMaterializeEvent path (stamps message kinds).
            materializeOutbound: !isDefined(materializeEvent),
            workflowRunId: runInfo.workflowRunId,
            allowEmptyBody: this.shouldPersistEmptyOutbound(),
          });
        } catch (error) {
          this.logger.warn(
            `Failed to persist outreach transcript: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }

      if (
        isDefined(materializeEvent) &&
        isDefined(this.gtmOutreachMessagePersistService)
      ) {
        try {
          const outboundMessageKind =
            this.getOutboundMessageKind(resolvedInput) ??
            resolveOutreachOutboundMessageKind({
              materializeEvent,
              messagingChannel: this.getMaterializeMessagingChannel(),
              explicitKind:
                typeof (resolvedInput as { messageKind?: unknown })
                  .messageKind === 'string'
                  ? (resolvedInput as { messageKind: string }).messageKind
                  : null,
            });

          await this.gtmOutreachMessagePersistService.materializeCandidateEvent(
            {
              workspaceId: runInfo.workspaceId,
              event: materializeEvent,
              candidateId: resolvedInput.candidateId,
              linkedinProfileId: resolvedLinkedinProfileId,
              messagingChannel: this.getMaterializeMessagingChannel(),
              outboundMessageKind,
              workflowRunId: runInfo.workflowRunId,
            },
          );
        } catch (error) {
          this.logger.warn(
            `Failed to materialize GTM ${materializeEvent}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
      }
    }

    if (toolOutput.success && !isAlreadyDone && !skipPacing && pacingChannel) {
      await this.gtmUnipilePacingService.stampSuccess({
        workspaceId: runInfo.workspaceId,
        workspaceMemberId: resolvedInput.workspaceMemberId ?? '',
        projectId: pacingProjectId,
        channel: pacingChannel,
        patch: pacingPatch,
      });
    }

    try {
      await this.unipileStepLogService.setStepLog({
        workflowRunId: runInfo.workflowRunId,
        workspaceId: runInfo.workspaceId,
        stepId: currentStepId,
        stepLog: this.buildStepLog({
          input: resolvedInput,
          output: toolOutput,
          durationMs,
        }),
      });
    } catch (error) {
      this.logger.warn(
        `Failed to persist Unipile step log for workflowRun=${runInfo.workflowRunId}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return {
      result: toolOutput.result as object,
      error: toolOutput.error,
    };
  }

  protected override async postprocessInput(
    resolvedInput: TInput,
    workspaceId: string,
  ): Promise<TInput> {
    let workspaceMemberId = resolvedInput.workspaceMemberId?.trim() ?? '';

    if (
      !isNonEmptyString(workspaceMemberId) ||
      !isValidUuid(workspaceMemberId)
    ) {
      workspaceMemberId = await this.resolveDefaultWorkspaceMemberId({
        workspaceId,
        accountType: this.getAccountType(),
      });
    }

    if (!isNonEmptyString(workspaceMemberId)) {
      throw new WorkflowStepExecutorException(
        'Workspace member is required to resolve the Unipile account',
        WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
      );
    }

    const unipileAccountId = await this.resolveUnipileAccountId({
      workspaceMemberId,
      workspaceId,
      accountType: this.getAccountType(),
    });

    const linkedinProfileId =
      await this.gtmUnipilePacingService.resolveLinkedinProfileId({
        workspaceId,
        linkedinProfileId: resolvedInput.linkedinProfileId,
        linkedinUrl: resolvedInput.linkedinUrl,
      });

    return {
      ...resolvedInput,
      workspaceMemberId,
      unipileAccountId,
      linkedinProfileId,
    };
  }

  private async resolveDefaultWorkspaceMemberId({
    workspaceId,
    accountType,
  }: {
    workspaceId: string;
    accountType: UnipileMessagingAccountType;
  }): Promise<string> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const profileRepository =
          await this.globalWorkspaceOrmManager.getRepository<WorkspaceMemberProfileUnipileFields>(
            workspaceId,
            'workspaceMember',
            { shouldBypassPermissionChecks: true },
          );
        const profiles = await profileRepository.find({ take: 25 });
        const match = profiles.find((profile) =>
          accountType === 'linkedin'
            ? isNonEmptyString(profile.linkedinUnipileAccountId)
            : isNonEmptyString(profile.whatsappUnipileAccountId),
        );

        return match?.id ?? '';
      },
      authContext,
    );
  }

  private async resolveUnipileAccountId({
    workspaceMemberId,
    workspaceId,
    accountType,
  }: {
    workspaceMemberId: string;
    workspaceId: string;
    accountType: UnipileMessagingAccountType;
  }): Promise<string> {
    const authContext = buildSystemAuthContext(workspaceId);

    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const profileRepository =
          await this.globalWorkspaceOrmManager.getRepository<WorkspaceMemberProfileUnipileFields>(
            workspaceId,
            'workspaceMember',
            { shouldBypassPermissionChecks: true },
          );

        const profile = await profileRepository.findOne({
          where: { id: workspaceMemberId },
          select: {
            id: true,
            linkedinUnipileAccountId: true,
            whatsappUnipileAccountId: true,
          },
        });

        if (!isDefined(profile)) {
          throw new WorkflowStepExecutorException(
            `No workspace member found for member '${workspaceMemberId}'`,
            WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
          );
        }

        const unipileAccountId =
          accountType === 'linkedin'
            ? (profile.linkedinUnipileAccountId?.trim() ?? '')
            : (profile.whatsappUnipileAccountId?.trim() ?? '');

        if (!isNonEmptyString(unipileAccountId)) {
          const fallbackAccountId =
            await this.resolveMissingUnipileAccountFallback(workspaceId);

          if (isNonEmptyString(fallbackAccountId)) {
            return fallbackAccountId;
          }

          throw new WorkflowStepExecutorException(
            `No ${accountType} Unipile account configured for workspace member '${workspaceMemberId}'`,
            WorkflowStepExecutorExceptionCode.INVALID_STEP_INPUT,
          );
        }

        return unipileAccountId;
      },
      authContext,
    );
  }

  // Pre-book a LinkedIn rate-limit slot at window open so many connects
  // deferred together resume on unique paced times instead of one instant.
  private async resolveStaggeredSendWindowWaitMs({
    check,
    pacingChannel,
    unipileAccountId,
    workflowRunId,
    currentStepId,
  }: {
    check: OutreachThrottleCheckResult;
    pacingChannel: OutreachThrottleChannel;
    unipileAccountId: string | undefined;
    workflowRunId: string;
    currentStepId: string;
  }): Promise<number> {
    if (check.reason !== 'outside_send_window') {
      return check.delayMs;
    }

    const accountId = unipileAccountId?.trim() ?? '';
    const rateLimitMethod =
      outreachThrottleChannelToLinkedinRateLimitMethod(pacingChannel);
    const limiter = getRegisteredAccountRateLimiter();
    const asOfMs =
      check.nextSendAt?.getTime() ?? Date.now() + Math.max(0, check.delayMs);

    if (
      !limiter ||
      !isNonEmptyString(accountId) ||
      !isDefined(rateLimitMethod) ||
      !Number.isFinite(asOfMs)
    ) {
      return check.delayMs;
    }

    let slotWaitMs = 0;

    await runWithAccountRateLimitReservation(
      `${workflowRunId}:${currentStepId}`,
      async () => {
        await runWithAccountRateLimitAcquireScope(async () => {
          const result = await limiter.tryAcquire({
            provider: 'linkedin',
            accountId,
            method: rateLimitMethod,
            asOfMs,
          });

          slotWaitMs = result.waitMs;
          // Leave the reservation held across the Bull delay (no release).
        });
      },
    );

    return Math.max(0, asOfMs + slotWaitMs - Date.now());
  }
}
