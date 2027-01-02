import { Injectable, Logger } from '@nestjs/common';

import { isCandidateFlagTrue, toCandidateSource } from 'twenty-shared/arx';
import { v4 as uuidv4 } from 'uuid';

import { reportIncompleteTemplate } from 'src/engine/core-modules/arx-chat/utils/report-incomplete-template.util';
import { getReferrerName } from 'src/engine/core-modules/arx-chat/utils/get-referrer-name.util';
import { buildChaserMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-message.util';
import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { WhatsappRecruiterNotifierService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-recruiter-notifier.service';
import { WhatsappTemplateSelectorService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-selector.service';
import { WhatsappTemplateSenderService } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-sender.service';
import {
  nameTemplateVariables,
  REFERRAL_OPENER_TEMPLATE,
  type WhatsappTemplateContext,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template.registry';
import { buildWhatsappTemplateTimeContext } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-template-context.util';
import {
  describeWhatsappSendFailure,
  type WhatsappSendFailure,
} from 'src/engine/core-modules/arx-chat/utils/whatsapp-send-failure.util';
import { UNKNOWN_COUNTRY_REASON } from 'src/engine/core-modules/arx-chat/utils/missing-recipient.util';
import { getWhatsappRecipient } from 'src/engine/core-modules/arx-chat/utils/whatsapp-recipient.util';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';

export type RecoverWhatsappSendInput = {
  workspaceId: string;
  candidateId: string;
  // The chatMessage row Meta rejected; also the dedupe key
  failedMessageId: string;
  failure: WhatsappSendFailure;
  // The text that could not be sent, so the template keeps the same intent
  failedMessageText?: string;
  apiToken: string;
};

export type RecoverWhatsappSendResult = {
  action:
    | 'retried_with_template'
    | 'held_incomplete'
    | 'notified_recruiter'
    | 'skipped';
  templateName?: string;
  detail: string;
};

// Turns a rejected free-form send into either a template retry or a recruiter
// alert. Called from the status webhook, which can be replayed, so every step
// is idempotent on the failed message id.
@Injectable()
export class WhatsappReengagementService {
  private readonly logger = new Logger(WhatsappReengagementService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly templateSender: WhatsappTemplateSenderService,
    private readonly templateSelector: WhatsappTemplateSelectorService,
    private readonly recruiterNotifier: WhatsappRecruiterNotifierService,
  ) {}

  async recover(
    input: RecoverWhatsappSendInput,
  ): Promise<RecoverWhatsappSendResult> {
    const candidate = await new FilterCandidates(
      this.workspaceQueryService,
      this.staticGraphQLService,
    ).getCandidateDetailsById(input.candidateId, input.apiToken);

    if (!candidate) {
      return { action: 'skipped', detail: 'Candidate not found' };
    }

    // A stopped chat or an opted-out candidate must not be messaged again, even
    // to recover a failed send.
    if (isCandidateFlagTrue(candidate, 'stopChat')) {
      return { action: 'skipped', detail: 'The candidate chat is stopped' };
    }

    const phone = getWhatsappRecipient(candidate.people?.phones);

    if (!phone) {
      return {
        action: 'skipped',
        detail: candidate.people?.phones?.primaryPhoneNumber
          ? UNKNOWN_COUNTRY_REASON
          : 'Candidate has no phone number',
      };
    }

    const candidateJob = candidate.project;
    const workspaceMember = candidateJob
      ? await new WorkspaceMemberArxService(
          this.staticGraphQLService,
        ).getByProject(candidateJob, input.apiToken)
      : null;

    const approvedTemplateNames =
      await this.templateSender.listApprovedTemplateNames(input.apiToken);

    const chaser = buildChaserMessage({
      audience: 'candidate',
      firstName: candidate.name,
      role: candidateJob?.name,
      message: input.failedMessageText ?? '',
    });
    // Its wording says there is an application under way, so it is only true,
    // and only a utility message for Meta, once the candidate has replied
    const hasReplied = (candidate.chatMessages?.edges ?? []).some(
      ({ node }) => node.name === 'candidateMessage',
    );
    const canSendChaser =
      Boolean(input.failedMessageText?.trim()) &&
      approvedTemplateNames.includes(chaser.templateName) &&
      hasReplied;
    const selectionInput = {
      workspaceId: input.workspaceId,
      failedMessage: input.failedMessageText,
      candidateFirstName: candidate.name ?? '',
      jobPositionName: candidateJob?.name,
      companyName: candidateJob?.company?.name,
      jobLocation: candidateJob?.jobLocation,
      candidateSource: candidate.source ?? '',
      approvedTemplateNames,
    };
    const followUp = canSendChaser
      ? await this.templateSelector.select({
          ...selectionInput,
          purpose: 'replied_follow_up',
        })
      : null;

    if (canSendChaser && followUp?.templateName === chaser.templateName) {
      const sent = await this.templateSender.sendWithParameters(
        { recipient: phone, ...chaser },
        input.apiToken,
      );

      if (sent.status === 'sent') {
        await this.recordTemplateSend({
          candidate,
          workspaceMember,
          templateName: chaser.templateName,
          text: chaser.text,
          parameters: sent.parameters,
          phone,
          messageId: sent.messageId,
          apiToken: input.apiToken,
        });

        return {
          action: 'retried_with_template',
          templateName: chaser.templateName,
          detail: 'The same message was sent inside the chaser template',
        };
      }
    }

    const selection =
      followUp && followUp.templateName !== chaser.templateName
        ? followUp
        : toCandidateSource(candidate.source) === 'referral' && !hasReplied
          ? // Every other opener says we have their resume, which is not true
            {
              templateName: REFERRAL_OPENER_TEMPLATE,
              rationale: 'Another candidate recommended them',
            }
          : await this.templateSelector.select({
              ...selectionInput,
              purpose: 'reengagement',
            });

    const workspace = await this.workspaceQueryService.getWorkspaceById(
      input.workspaceId,
    );
    const context = this.buildTemplateContext(
      candidate,
      candidateJob,
      workspaceMember,
      workspace,
    );

    const sendResult = await this.templateSender.sendTemplate(
      {
        recipient: phone,
        templateName: selection.templateName,
        context,
      },
      input.apiToken,
    );

    if (sendResult.status === 'sent') {
      await this.recordTemplateSend({
        candidate,
        workspaceMember,
        templateName: selection.templateName,
        text: sendResult.text ?? `[Template: ${selection.templateName}]`,
        parameters: sendResult.parameters,
        phone,
        messageId: sendResult.messageId,
        apiToken: input.apiToken,
      });

      return {
        action: 'retried_with_template',
        templateName: selection.templateName,
        detail: selection.rationale,
      };
    }

    if (sendResult.status === 'incomplete') {
      return {
        action: 'held_incomplete',
        templateName: selection.templateName,
        detail: await reportIncompleteTemplate({
          workspaceId: input.workspaceId,
          candidateId: input.candidateId,
          templateName: selection.templateName,
          missing: sendResult.missing,
        }),
      };
    }

    // The retry failed too, so the recruiter has to take over
    await this.recruiterNotifier.notify({
      workspaceId: input.workspaceId,
      recruiterEmail: workspaceMember?.userEmail ?? null,
      recruiterWhatsappPhone: workspaceMember?.phoneNumber ?? null,
      candidateName: candidate.name ?? 'the candidate',
      candidateId: input.candidateId,
      reason: describeWhatsappSendFailure(input.failure),
      suggestedAction: `The template retry also failed: ${sendResult.error}. Reply to them from the app or try another template.`,
    });

    return {
      action: 'notified_recruiter',
      templateName: selection.templateName,
      detail: sendResult.error,
    };
  }

  private buildTemplateContext(
    candidate: Awaited<ReturnType<FilterCandidates['getCandidateDetailsById']>>,
    candidateJob: NonNullable<
      Awaited<ReturnType<FilterCandidates['getCandidateDetailsById']>>
    >['project'],
    workspaceMember: Awaited<
      ReturnType<WorkspaceMemberArxService['getByProject']>
    >,
    workspace: Awaited<ReturnType<WorkspaceQueryService['getWorkspaceById']>>,
  ): WhatsappTemplateContext {
    const firstName = workspaceMember?.name?.firstName ?? '';
    const lastName = workspaceMember?.name?.lastName ?? '';
    const { dayText, meetingWeekdayDate, meetingShortDate } =
      buildWhatsappTemplateTimeContext();

    return {
      candidateFirstName: candidate?.name ?? '',
      recruiterName: [firstName, lastName].filter(Boolean).join(' '),
      recruiterFirstName: firstName,
      recruiterJobTitle: workspaceMember?.jobTitle ?? '',
      recruiterCompanyName: workspace?.companyName?.trim() ?? '',
      recruiterCompanyDescription: workspace?.summary?.trim() ?? '',
      jobPositionName: candidateJob?.name ?? '',
      jobLocation: candidateJob?.jobLocation ?? '',
      companyName: candidateJob?.company?.name ?? '',
      descriptionOneliner:
        candidateJob?.companyDetails ??
        candidateJob?.company?.descriptionOneliner ??
        '',
      candidateSource: toCandidateSource(candidate?.source),
      referrerName: getReferrerName(candidate),
      videoInterviewLink:
        candidate?.videoInterview?.edges?.[0]?.node?.interviewLink
          ?.primaryLinkUrl ?? '',
      discussionDate: '',
      nextStep: '',
      availableDate: '',
      dayText,
      meetingWeekdayDate,
      meetingShortDate,
      recruiterUpdateText: '',
    };
  }

  // The retry is a real outbound message, so it belongs in the transcript the
  // recruiter reads.
  private async recordTemplateSend({
    candidate,
    workspaceMember,
    templateName,
    text,
    parameters,
    phone,
    messageId,
    apiToken,
  }: {
    candidate: NonNullable<
      Awaited<ReturnType<FilterCandidates['getCandidateDetailsById']>>
    >;
    workspaceMember: Awaited<
      ReturnType<WorkspaceMemberArxService['getByProject']>
    >;
    templateName: string;
    // What the transcript shows for it
    text: string;
    parameters: string[];
    phone: string;
    messageId: string | null;
    apiToken: string;
  }): Promise<void> {
    try {
      await new UpdateChat(
        this.workspaceQueryService,
        this.staticGraphQLService,
      ).updateCandidateEngagementDataInTable(
        candidate,
        {
          id: uuidv4(),
          candidateProfile: candidate,
          candidateFirstName: candidate.name ?? '',
          phoneNumberFrom: workspaceMember?.phoneNumber ?? '',
          whatsappMessageType: templateName,
          phoneNumberTo: phone,
          messages: [{ content: text }],
          messageType: 'botMessage',
          messageObj: [
            {
              role: 'assistant',
              content: text,
              template: {
                name: templateName,
                variables: nameTemplateVariables(templateName, parameters),
              },
            },
          ],
          lastEngagementChatControl: 'startChat',
          whatsappDeliveryStatus: 'sent',
          externalMessageId: messageId ?? '',
          typeOfMessage: 'whatsapp-official',
        },
        apiToken,
        true,
      );
    } catch (error) {
      // The message went out; a transcript write failure must not undo that
      this.logger.warn(
        `Could not record re-engagement template send for ${candidate.id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
