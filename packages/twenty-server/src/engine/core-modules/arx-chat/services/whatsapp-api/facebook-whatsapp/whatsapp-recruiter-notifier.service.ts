import { Injectable, Logger } from '@nestjs/common';

import { EmailService } from 'src/engine/core-modules/email/email.service';
import { CANDIDATE_NEWS_PREFIX } from 'src/engine/core-modules/recruiter-agent/constants/agent-originated-message.constants';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';

export type NotifyRecruiterOfSendFailureInput = {
  workspaceId: string;
  // The project thread the failure belongs to, when the candidate has a project
  threadId?: string | null;
  recruiterEmail?: string | null;
  // The recruiter's own WhatsApp number, already checked against their 24h window
  recruiterWhatsappPhone?: string | null;
  candidateName: string;
  candidateId: string;
  // Plain-language reason, from describeWhatsappSendFailure
  reason: string;
  // What the recruiter can do about it
  suggestedAction: string;
};

export type NotifyRecruiterOfSendFailureResult = {
  inApp: boolean;
  whatsapp: boolean;
  email: boolean;
};

// The recruiter's own WhatsApp has the same 24h window as the candidate's, so a
// WhatsApp-only alert would fail exactly when it is needed. The in-app thread
// is the guaranteed channel; WhatsApp and email are best-effort extras.
@Injectable()
export class WhatsappRecruiterNotifierService {
  private readonly logger = new Logger(WhatsappRecruiterNotifierService.name);

  constructor(
    private readonly agentChatService: AgentChatService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly emailService: EmailService,
  ) {}

  async notify(
    input: NotifyRecruiterOfSendFailureInput,
  ): Promise<NotifyRecruiterOfSendFailureResult> {
    const body = [
      `A WhatsApp message to ${input.candidateName} could not be sent.`,
      input.reason,
      input.suggestedAction,
    ].join(' ');

    const result: NotifyRecruiterOfSendFailureResult = {
      inApp: false,
      whatsapp: false,
      email: false,
    };

    if (input.threadId) {
      try {
        await this.agentChatService.addMessage({
          threadId: input.threadId,
          workspaceId: input.workspaceId,
          uiMessage: {
            role: 'user',
            parts: [
              {
                type: 'text',
                text: `${CANDIDATE_NEWS_PREFIX} ${body} (candidateId: ${input.candidateId}) (automatic note, no reply needed)`,
              },
            ],
          },
        });
        result.inApp = true;
      } catch (error) {
        this.logger.warn(
          `Could not post send-failure note to thread ${input.threadId}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    if (input.recruiterWhatsappPhone) {
      try {
        const sent = await this.whatsappCloudSenderService.sendText(
          input.recruiterWhatsappPhone.replace(/\D/g, ''),
          body,
        );
        result.whatsapp = sent.length > 0;
      } catch (error) {
        this.logger.warn(
          `Could not notify recruiter on WhatsApp: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    // Email is the fallback when the recruiter is outside their WhatsApp window
    if (!result.whatsapp && input.recruiterEmail) {
      try {
        await this.emailService.send({
          to: input.recruiterEmail,
          subject: `WhatsApp message to ${input.candidateName} could not be sent`,
          text: body,
        });
        result.email = true;
      } catch (error) {
        this.logger.warn(
          `Could not email recruiter: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    return result;
  }
}
