import { Injectable, Logger } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { type ObjectLiteral } from 'typeorm';

import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { ClientLaneGuardService } from 'src/engine/core-modules/client-agent/services/client-lane-guard.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { AgreementEmailService } from 'src/engine/core-modules/service-agreement/services/agreement-email.service';
import { AgreementPdfService } from 'src/engine/core-modules/service-agreement/services/agreement-pdf.service';
import {
  isConfidentialCompany,
  ServiceAgreementStatusService,
} from 'src/engine/core-modules/service-agreement/services/service-agreement-status.service';
import { SignedAgreementCheckService } from 'src/engine/core-modules/service-agreement/services/signed-agreement-check.service';
import {
  type AgreementChannel,
  type AgreementCompanyDetails,
  type AgreementContext,
  type AgreementEmail,
  type AgreementScope,
  type ServiceAgreementStatus,
} from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import {
  isValidGstNumber,
  normalizeGstNumber,
} from 'src/engine/core-modules/service-agreement/utils/gst-number.util';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappAgentMediaService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';

const NOT_SET_UP =
  'Service agreements are not set up for this workspace. Carry on without one.';

export type AgreementDelivery = {
  filename: string;
  // Where it went, and why it did not go on a channel that was asked for
  delivered: string[];
  failed: string[];
};

type AgreementFile = { buffer: Buffer; filename: string; mimeType: string };

// Sends the service agreement, takes the signed copy back and tells the
// recruiter. Errors are thrown as sentences the calling agent can act on.
@Injectable()
export class ServiceAgreementService {
  private readonly logger = new Logger(ServiceAgreementService.name);

  constructor(
    private readonly statusService: ServiceAgreementStatusService,
    private readonly agreementPdfService: AgreementPdfService,
    private readonly agreementEmailService: AgreementEmailService,
    private readonly signedAgreementCheckService: SignedAgreementCheckService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly whatsappAgentMediaService: WhatsappAgentMediaService,
    private readonly agentMessageLogService: AgentMessageLogService,
    private readonly laneNewsService: LaneNewsService,
    private readonly clientLaneGuardService: ClientLaneGuardService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly recruiterApiTokenService: RecruiterApiTokenService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
  ) {}

  async getStatusForClient({
    workspaceId,
    clientContactId,
  }: AgreementScope): Promise<string> {
    return (
      (await this.statusService.describeForClient(
        workspaceId,
        clientContactId,
      )) ?? NOT_SET_UP
    );
  }

  // The PDF for any company, without sending it
  async generate(
    workspaceId: string,
    details: AgreementCompanyDetails,
  ): Promise<{ fileId: string; filename: string; missingTerms: string[] }> {
    const settings = await this.statusService.getSettings(workspaceId);

    if (!settings) {
      throw new Error(NOT_SET_UP);
    }

    const { buffer, filename, missingTerms } =
      await this.agreementPdfService.render(
        settings,
        this.cleanDetails(details),
      );
    const stored = await this.whatsappAgentMediaService.storeAsAgentChatFile({
      buffer,
      filename,
      workspaceId,
    });

    if (!stored) {
      throw new Error('The agreement was created but could not be saved');
    }

    return { fileId: stored.id, filename, missingTerms };
  }

  async send({
    scope,
    details,
    requestedBy,
    channels,
    email,
    phone,
    threadId,
    shouldLogMessage,
  }: {
    scope: AgreementScope;
    details: AgreementCompanyDetails;
    requestedBy: 'client' | 'recruiter';
    channels: AgreementChannel[];
    email?: AgreementEmail;
    // The number the client is writing from, when it is known
    phone?: string;
    threadId?: string | null;
    shouldLogMessage: boolean;
  }): Promise<AgreementDelivery> {
    const { workspaceId, clientContactId } = scope;
    const context = await this.getContextOrThrow(scope);

    if (requestedBy === 'client' && !context.settings.isClientSendingEnabled) {
      throw new Error(
        'The recruiter sends the agreement. Tell the client the recruiter will share it.',
      );
    }

    if (!context.companyId || isConfidentialCompany(context.companyName)) {
      throw new Error(
        'This client is not linked to a named company, so the recruiter has to handle the agreement.',
      );
    }

    const phoneDigits = phone?.replace(/\D/g, '') || context.phoneDigits;
    const emailAddress = email?.to?.trim() || context.contactEmail;

    // Asked for before anything goes out, so both can go together
    if (channels.includes('email') && context.mailboxId && !emailAddress) {
      throw new Error(
        'There is no email address for this client. Ask for it, or send on WhatsApp only.',
      );
    }

    if (channels.includes('email') && !email) {
      throw new Error('Write the email subject and body to send it by email.');
    }

    if (
      await this.clientLaneGuardService.isOptedOut({
        workspaceId,
        clientContactId,
      })
    ) {
      throw new Error('The client has opted out of messages');
    }

    if (
      requestedBy === 'client' &&
      !(await this.clientLaneGuardService.consumeOutboundSlot({
        workspaceId,
        clientContactId,
        projectId: scope.projectId,
      }))
    ) {
      throw new Error('Too many messages to this client. Try again later.');
    }

    const cleanDetails = this.cleanDetails(details);
    const { buffer, filename, missingTerms } =
      await this.agreementPdfService.render(context.settings, cleanDetails);

    if (missingTerms.length > 0) {
      throw new Error(
        `The agreement still has blank terms (${missingTerms.join(', ')}), so it was not sent. The recruiter has to set them first.`,
      );
    }

    const file = { buffer, filename, mimeType: 'application/pdf' };
    const delivered: string[] = [];
    const failed: string[] = [];
    let whatsappMessage: { messageId: string | null } | null = null;

    if (channels.includes('whatsapp')) {
      whatsappMessage = phoneDigits
        ? await this.whatsappCloudSenderService.sendMedia({
            to: phoneDigits,
            kind: 'document',
            ...file,
          })
        : null;

      if (whatsappMessage) {
        delivered.push('WhatsApp');
      } else {
        failed.push(
          phoneDigits
            ? 'WhatsApp did not accept it; the client may need to write to us first'
            : 'the client contact has no WhatsApp number',
        );
      }
    }

    if (channels.includes('email') && email) {
      try {
        await this.agreementEmailService.send({
          workspaceId,
          context,
          to: emailAddress ?? '',
          subject: email.subject,
          body: email.body,
          file,
        });
        delivered.push(`email to ${emailAddress}`);
      } catch (error) {
        failed.push(
          `email failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (delivered.length === 0) {
      throw new Error(`The agreement was not sent: ${failed.join('; ')}.`);
    }

    // It has been delivered: a problem from here on must not make the agent
    // send it again
    await this.attempt('save the sent agreement', async () => {
      await this.updateCompany(workspaceId, context.companyId, (company) => ({
        // Another copy does not undo a signature or a waiver
        ...(context.status === 'SIGNED' || context.status === 'WAIVED'
          ? {}
          : {
              serviceAgreementStatus: 'SENT',
              serviceAgreementSentAt: new Date(),
              serviceAgreementSignedAt: null,
            }),
        legalName: cleanDetails.legalName,
        ...(cleanDetails.gstNumber
          ? { gstNumber: cleanDetails.gstNumber }
          : {}),
        ...(cleanDetails.registrationNumber
          ? { companyRegistrationNumber: cleanDetails.registrationNumber }
          : {}),
        // An address already on the record was put there by the team
        ...(cleanDetails.address && !company.address?.addressStreet1
          ? {
              address: {
                ...company.address,
                addressStreet1: cleanDetails.address,
              },
            }
          : {}),
      }));
    });

    // The address the client gave is kept for next time
    if (
      emailAddress &&
      !context.contactEmail &&
      context.personId &&
      delivered.includes(`email to ${emailAddress}`)
    ) {
      await this.attempt('save the client email address', () =>
        this.savePersonEmail(workspaceId, context.personId, emailAddress),
      );
    }

    const externalMessageId = whatsappMessage?.messageId ?? null;

    if (shouldLogMessage && whatsappMessage) {
      await this.attempt('log the sent agreement', async () => {
        await this.agentMessageLogService.log({
          workspaceId,
          direction: 'out',
          recruiterId: null,
          projectId: scope.projectId ?? context.latestProjectId,
          phoneFrom: this.whatsappCloudSenderService.getAgentPhoneNumberId(),
          phoneTo: `+${phoneDigits}`,
          text: `[document: ${filename}]`,
          externalMessageId,
          messageObj: {
            threadId: threadId ?? null,
            replyToMessageId: null,
            routedBy: 'agent',
          },
          lane: 'client',
          clientContactId,
        });
      });
    }

    await this.attach(scope, context, file);

    if (requestedBy === 'client') {
      const needsSignature =
        context.status !== 'SIGNED' && context.status !== 'WAIVED';
      const fileId = await this.store(workspaceId, file);

      await this.tellMainAgent(
        scope,
        context,
        `was sent the service agreement (${[...delivered, ...failed].join('; ')})${fileId ? `, fileId: ${fileId}` : ''}${needsSignature ? '. Set a reminder for the signed copy' : ''}`,
        // The main agent follows up on signatures, so it has to wake
        !needsSignature,
      );
    }

    return { filename, delivered, failed };
  }

  // Checks the copy the client sent back. Only a clean copy is marked as
  // signed; anything doubtful goes to the recruiter.
  async recordSignedCopy({
    scope,
    file,
    fileId,
  }: {
    scope: AgreementScope;
    file: AgreementFile;
    fileId?: string;
  }): Promise<string> {
    const context = await this.getContextOrThrow(scope);

    if (!context.companyId || isConfidentialCompany(context.companyName)) {
      throw new Error(
        'This client is not linked to a named company, so the recruiter has to handle the agreement.',
      );
    }

    if (context.status === 'SIGNED') {
      return this.statusService.describeContextForClient(context);
    }

    const check = await this.signedAgreementCheckService.check({
      workspaceId: scope.workspaceId,
      context,
      file,
    });

    if (check.outcome === 'rejected') {
      throw new Error(
        `This copy cannot be accepted: ${check.reason}. Tell the client what is missing and ask for a new copy.`,
      );
    }

    const isSigned = check.outcome === 'signed';

    await this.updateCompany(scope.workspaceId, context.companyId, () => ({
      serviceAgreementStatus: isSigned ? 'SIGNED' : 'RETURNED',
      ...(isSigned ? { serviceAgreementSignedAt: new Date() } : {}),
    }));
    await this.attach(scope, context, {
      ...file,
      filename: `Signed agreement - ${file.filename}`,
    });
    const savedFileId = fileId ?? (await this.store(scope.workspaceId, file));

    await this.tellMainAgent(
      scope,
      context,
      `${check.outcome === 'signed' ? 'sent back the signed service agreement, and the check found nothing wrong' : `sent back a copy of the service agreement that needs a person to check it: ${check.reason}`}${savedFileId ? ` (fileId: ${savedFileId})` : ''}`,
    );

    return isSigned
      ? 'The signed agreement is saved and the recruiter has been told.'
      : 'The copy is saved but not accepted yet: the recruiter will check it.';
  }

  async requestChange(scope: AgreementScope, request: string): Promise<void> {
    const context = await this.getContextOrThrow(scope);

    // Asking about a signed agreement must not undo the signature
    if (context.companyId && context.status === 'SENT') {
      await this.updateCompany(scope.workspaceId, context.companyId, () => ({
        serviceAgreementStatus: 'CHANGES_REQUESTED',
      }));
    }

    await this.tellMainAgent(
      scope,
      context,
      `has a question or change on the service agreement: "${request}"`,
    );
  }

  // The recruiter's own word: signed by email, waived, or start over
  async setStatus(
    scope: AgreementScope,
    status: Extract<ServiceAgreementStatus, 'SIGNED' | 'WAIVED'> | null,
  ): Promise<void> {
    const context = await this.getContextOrThrow(scope);

    if (!context.companyId || isConfidentialCompany(context.companyName)) {
      throw new Error(
        'Link this client contact to a named company first; the agreement is kept on the company.',
      );
    }

    await this.updateCompany(scope.workspaceId, context.companyId, () => ({
      serviceAgreementStatus: status,
      serviceAgreementSignedAt: status === 'SIGNED' ? new Date() : null,
    }));
  }

  private async getContextOrThrow({
    workspaceId,
    clientContactId,
  }: AgreementScope): Promise<AgreementContext> {
    const context = await this.statusService.getContext(
      workspaceId,
      clientContactId,
    );

    if (!context) {
      throw new Error(NOT_SET_UP);
    }

    return context;
  }

  private cleanDetails(
    details: AgreementCompanyDetails,
  ): AgreementCompanyDetails {
    const gstNumber = details.gstNumber
      ? normalizeGstNumber(details.gstNumber)
      : null;

    if (gstNumber && !isValidGstNumber(gstNumber)) {
      throw new Error(
        `${gstNumber} is not a valid GST number. Ask the client to check it.`,
      );
    }

    return { ...details, gstNumber };
  }

  private async updateCompany(
    workspaceId: string,
    companyId: string | null,
    buildPatch: (
      company: ObjectLiteral & {
        address?: { addressStreet1?: string | null } | null;
      },
    ) => Record<string, unknown>,
  ): Promise<void> {
    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const companyRepository =
        await this.globalWorkspaceOrmManager.getRepository<ObjectLiteral>(
          workspaceId,
          'company',
          { shouldBypassPermissionChecks: true },
        );
      const company = await companyRepository.findOneOrFail({
        where: { id: companyId },
      });

      await companyRepository.update(company.id, buildPatch(company));
    }, buildSystemAuthContext(workspaceId));
  }

  private async savePersonEmail(
    workspaceId: string,
    personId: string | null,
    primaryEmail: string,
  ): Promise<void> {
    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const personRepository =
        await this.globalWorkspaceOrmManager.getRepository<ObjectLiteral>(
          workspaceId,
          'person',
          { shouldBypassPermissionChecks: true },
        );
      const person = await personRepository.findOneOrFail({
        where: { id: personId },
      });

      await personRepository.update(person.id, {
        emails: { ...person.emails, primaryEmail: primaryEmail.toLowerCase() },
      });
    }, buildSystemAuthContext(workspaceId));
  }

  private async attach(
    scope: AgreementScope,
    context: AgreementContext,
    file: AgreementFile,
  ): Promise<void> {
    await this.attempt('attach the agreement', async () => {
      const apiToken = await this.recruiterApiTokenService.getToken({
        workspaceId: scope.workspaceId,
      });

      if (!apiToken) {
        throw new Error('the workspace has no API key');
      }

      const attachment = await new AttachmentProcessingService(
        this.staticGraphQLService,
      ).createAttachmentFromBuffer(
        {
          buffer: file.buffer,
          name: file.filename,
          fileCategory: file.mimeType.startsWith('image/')
            ? 'IMAGE'
            : 'TEXT_DOCUMENT',
          targetClientContactId: scope.clientContactId,
          targetProjectId:
            scope.projectId ?? context.latestProjectId ?? undefined,
        },
        apiToken,
      );

      if (!attachment) {
        throw new Error('the upload returned no attachment');
      }
    });
  }

  private async store(
    workspaceId: string,
    { buffer, filename }: AgreementFile,
  ): Promise<string | null> {
    const stored = await this.whatsappAgentMediaService.storeAsAgentChatFile({
      buffer,
      filename,
      workspaceId,
    });

    return stored?.id ?? null;
  }

  private async tellMainAgent(
    scope: AgreementScope,
    context: AgreementContext,
    fact: string,
    isQuiet = false,
  ): Promise<void> {
    const projectId = scope.projectId ?? context.latestProjectId;

    if (!isNonEmptyString(projectId)) {
      this.logger.warn(
        `No project to report on for client contact ${scope.clientContactId}: ${fact}`,
      );

      return;
    }

    const client = [
      context.contactName ?? 'The client',
      context.legalName ?? context.companyName,
    ]
      .filter(isNonEmptyString)
      .join(', ');

    await this.attempt('tell the main agent about the agreement', () =>
      this.laneNewsService.publish({
        workspaceId: scope.workspaceId,
        projectId,
        lane: 'client',
        events: [
          {
            id: `${scope.clientContactId}:agreement:${new Date().toISOString()}`,
            text: `${client} (clientContactId: ${scope.clientContactId}) ${fact}`,
            isQuiet,
          },
        ],
      }),
    );
  }

  private async attempt(
    action: string,
    callback: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await callback();
    } catch (error) {
      this.logger.error(
        `Could not ${action}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
