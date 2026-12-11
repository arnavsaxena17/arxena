import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { FeatureFlagKey } from 'twenty-shared/types';

import { isAccountRateLimitDeferredError } from 'src/engine/core-modules/account-rate-limit/account-rate-limit-deferred.error';
import { withAcquiredAccountRateLimit } from 'src/engine/core-modules/account-rate-limit/acquire-account-rate-limit.util';
import { FeatureFlagService } from 'src/engine/core-modules/feature-flag/services/feature-flag.service';
import { LinkedinProviderIdStoreService } from 'src/engine/core-modules/linkedin-profile-runtime/services/linkedin-provider-id.store';
import {
  SendLinkedinConnectionRequestToolInputZodSchema,
  type SendLinkedinConnectionRequestToolInput,
} from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/types/send-linkedin-connection-request-tool-input.type';
import { extractLinkedinProfileId } from 'src/engine/core-modules/outreach-command/utils/extract-linkedin-profile-id.util';
import { candidateStageImpliesConnectionRequestSent } from 'src/engine/core-modules/outreach-command/utils/outreach-command-materialize.util';
import { buildOutreachMockUnipileConnectionResponseId } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/is-outreach-mock-unipile-enabled.util';
import {
  createLinkedinUnipileMessagingServiceForTools,
  getUnipileToolErrorMessage,
  isUnipileAlreadyInvitedError,
  truncateLinkedinConnectionRequestMessage,
} from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/utils/unipile-messaging-tool.util';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

@Injectable()
export class SendLinkedinConnectionRequestTool implements Tool {
  private readonly logger = new Logger(SendLinkedinConnectionRequestTool.name);

  constructor(
    private readonly linkedinProviderIdStore: LinkedinProviderIdStoreService,
    private readonly featureFlagService: FeatureFlagService,
  ) {}

  description =
    'Send a LinkedIn connection request via Unipile. Requires a Unipile LinkedIn account ID and recipient profile.';
  inputSchema = SendLinkedinConnectionRequestToolInputZodSchema;

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const input = parameters as SendLinkedinConnectionRequestToolInput;
    const unipileAccountId = input.unipileAccountId?.trim() ?? '';
    const linkedinProfileId =
      extractLinkedinProfileId(input.linkedinProfileId) ||
      extractLinkedinProfileId(input.linkedinUrl);
    const message = truncateLinkedinConnectionRequestMessage(
      input.message ?? '',
    );

    if (!isNonEmptyString(unipileAccountId)) {
      return {
        success: false,
        message: 'Failed to send LinkedIn connection request',
        error: 'Unipile account ID is required',
      };
    }

    if (!isNonEmptyString(linkedinProfileId)) {
      return {
        success: false,
        message: 'Failed to send LinkedIn connection request',
        error: 'LinkedIn profile ID is required',
      };
    }

    try {
      const alreadySent = await this.hasAlreadySentConnectionRequest({
        workspaceId: context.workspaceId,
        candidateId: input.candidateId,
        linkedinProfileId,
      });

      if (alreadySent) {
        return {
          success: true,
          alreadyDone: true,
          message:
            'LinkedIn connection request was already sent to this recipient',
          result: {
            alreadyInvited: true,
            unipileAccountId,
            linkedinProfileId,
            message,
          },
        };
      }

      const isMockUnipileEnabled =
        await this.featureFlagService.isFeatureEnabled(
          FeatureFlagKey.IS_OUTREACH_MOCK_UNIPILE_ENABLED,
          context.workspaceId,
        );

      if (isMockUnipileEnabled) {
        this.logger.log(
          `IS_OUTREACH_MOCK_UNIPILE_ENABLED: skipping Unipile connection request for ${linkedinProfileId}`,
        );

        // Still acquire so send-window pre-reservations commit on resume
        // instead of leaving orphaned Redis holds.
        return withAcquiredAccountRateLimit(
          {
            provider: 'linkedin',
            accountId: unipileAccountId,
            method: 'connection_request',
          },
          async () => ({
            success: true,
            message: 'LinkedIn connection request sent successfully',
            result: {
              mock: true,
              unipileAccountId,
              linkedinProfileId,
              message,
              response: { id: buildOutreachMockUnipileConnectionResponseId() },
            },
          }),
        );
      }

      const messagingService = createLinkedinUnipileMessagingServiceForTools();
      const providerId = await this.linkedinProviderIdStore.resolveForSend({
        workspaceId: context.workspaceId,
        candidateId: input.candidateId,
        identifier: linkedinProfileId,
        fetchProviderId: () =>
          messagingService.resolveProviderId(
            unipileAccountId,
            linkedinProfileId,
          ),
      });
      const result = await messagingService.sendInvitation(
        unipileAccountId,
        linkedinProfileId,
        message,
        providerId,
      );

      this.logger.log(
        `LinkedIn connection request sent via Unipile account ${unipileAccountId}`,
      );

      return {
        success: true,
        message: 'LinkedIn connection request sent successfully',
        result: {
          unipileAccountId,
          linkedinProfileId: providerId,
          message,
          response: result,
        },
      };
    } catch (error) {
      if (isAccountRateLimitDeferredError(error)) {
        throw error;
      }

      // Unipile refuses a second invite to the same recipient within its
      // cooldown window. The recipient is already invited, so the step's goal
      // is met — report it as a benign no-op instead of failing the run.
      if (isUnipileAlreadyInvitedError(error)) {
        this.logger.warn(
          `LinkedIn connection request already sent to ${linkedinProfileId}: ${getUnipileToolErrorMessage(error)}`,
        );

        return {
          success: true,
          alreadyDone: true,
          message:
            'LinkedIn connection request was already sent to this recipient',
          result: {
            alreadyInvited: true,
            unipileAccountId,
            linkedinProfileId,
            message,
          },
        };
      }

      this.logger.error(
        `Failed to send LinkedIn connection request: ${getUnipileToolErrorMessage(error)}`,
      );

      return {
        success: false,
        message: 'Failed to send LinkedIn connection request',
        error: getUnipileToolErrorMessage(error),
      };
    }
  }

  private async hasAlreadySentConnectionRequest({
    workspaceId,
    candidateId,
    linkedinProfileId,
  }: {
    workspaceId: string;
    candidateId?: string;
    linkedinProfileId: string;
  }): Promise<boolean> {
    try {
      const candidate = await this.linkedinProviderIdStore.findCandidate({
        workspaceId,
        candidateId,
        identifier: linkedinProfileId,
      });

      if (
        !candidateStageImpliesConnectionRequestSent(
          candidate?.outreachSequenceStage,
        )
      ) {
        return false;
      }

      this.logger.warn(
        `Skipping LinkedIn connection request for candidate ${candidate?.id}: a connection request has already been sent to this recipient.`,
      );

      return true;
    } catch (error) {
      this.logger.warn(
        `Could not check prior LinkedIn connection request: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );

      return false;
    }
  }
}
