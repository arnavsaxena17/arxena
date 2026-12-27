import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { type ModelMessage } from 'ai';
import { In, IsNull, Repository } from 'typeorm';

import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';
import { buildChaserMessage } from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/chaser-message.util';
import { readLeadFileText } from 'src/engine/core-modules/recruiter-agent/utils/read-lead-file-text.util';
import { AgentMessageLogService } from './agent-message-log.service';
import { WhatsappLeadAgentService } from './whatsapp-lead-agent.service';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { WhatsappLeadEntity } from './entities/whatsapp-lead.entity';
import { WhatsappLeadMessageEntity } from './entities/whatsapp-lead-message.entity';
import {
  extractMedia,
  extractText,
  type WhatsappInboundMessage,
} from './utils/whatsapp-agent-reply.util';
import {
  FILE_WINDOW_CLOSED_REASON,
  isReplyWindowOpen,
  TEMPLATE_NOT_SENT_REASON,
} from './utils/reply-window.util';

const MAX_PROFILE_NAME_LENGTH = 100;
const MAX_TRANSCRIPT_MESSAGES = 40;
// Covers a whole intake chat the first time it is moved
const MAX_MOVED_MESSAGES = 200;
// Longer than an agent turn, which can create or read an agreement
const LEAD_LOCK_OPTIONS = { ms: 200, maxRetries: 750, ttl: 150_000 };
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEMP_FILE_BYTES = 20 * 1024 * 1024;

export type LeadSendResult =
  | { sent: true; text: string }
  | { sent: false; reason: string };

type IntakeLane = 'candidate' | 'client';

type LeadMessage = {
  message: WhatsappInboundMessage;
  phoneE164: string;
  fromPhone: string;
  // The name on the sender's WhatsApp profile
  profileName?: string | null;
};

// The one workspace that new clients and candidates land in. Customers with
// their own workspace are set up by hand.
const getIntakeWorkspaceId = (): string | null => {
  const workspaceId = process.env.WHATSAPP_INTAKE_WORKSPACE_ID?.trim() ?? '';

  return UUID_PATTERN.test(workspaceId) ? workspaceId : null;
};

// Unknown numbers have no workspace while they are being asked what they want,
// so the state lives in core (whatsappLead / whatsappLeadMessage). The intake
// agent reads that transcript, replies, and turns the lead into records in the
// intake workspace. A client's chat then moves to chatMessage. Nobody has to
// sign up.
@Injectable()
export class WhatsappLeadIntakeService {
  private readonly logger = new Logger(WhatsappLeadIntakeService.name);

  constructor(
    @InjectRepository(WhatsappLeadEntity)
    private readonly leadRepository: Repository<WhatsappLeadEntity>,
    @InjectRepository(WhatsappLeadMessageEntity)
    private readonly leadMessageRepository: Repository<WhatsappLeadMessageEntity>,
    private readonly mediaService: WhatsappAgentMediaService,
    private readonly sender: WhatsappCloudSenderService,
    private readonly cacheLockService: CacheLockService,
    private readonly whatsappLeadAgentService: WhatsappLeadAgentService,
    private readonly agentMessageLogService: AgentMessageLogService,
  ) {}

  // True for a number that intake already turned into records and that has no
  // login of its own
  async isIntakeLead(phoneE164: string): Promise<boolean> {
    const lead = await this.leadRepository.findOne({ where: { phoneE164 } });

    return Boolean(lead?.workspaceId) && !lead?.userWorkspaceId;
  }

  // The lead behind a client contact without a login, or null when intake does
  // not hold this number's conversation in this workspace
  async findIntakeLead({
    workspaceId,
    phoneE164,
  }: {
    workspaceId: string;
    phoneE164: string;
  }): Promise<WhatsappLeadEntity | null> {
    const lead = await this.leadRepository.findOne({
      where: { phoneE164, workspaceId },
    });

    return lead && !lead.userWorkspaceId ? lead : null;
  }

  // Writes to the lead for the recruiter, in the conversation their replies
  // come back to. Takes the same lock, so it never crosses a reply in progress.
  async writeToLead({
    lead,
    workspaceId,
    clientContactId,
    projectId,
    instruction,
    firstName,
    role,
  }: {
    lead: WhatsappLeadEntity;
    workspaceId: string;
    clientContactId: string;
    projectId: string | null;
    instruction: string;
    firstName: string | null;
    role: string | null;
  }): Promise<LeadSendResult> {
    return this.withLeadLock(lead.phoneE164, async () => {
      const isWindowOpen = await this.isLeadWindowOpen(lead);
      const text = await this.whatsappLeadAgentService.writeMessage({
        workspaceId,
        clientContactId,
        projectId,
        messages: await this.buildMessages(lead, null),
        instruction,
        isInsideTemplate: !isWindowOpen,
      });

      if (!text) {
        return { sent: false, reason: 'The client chat chose not to write' };
      }

      const to = lead.phoneE164.replace(/\D/g, '');

      if (isWindowOpen) {
        return (await this.sendAndLog(lead, to, text))
          ? { sent: true, text }
          : { sent: false, reason: 'WhatsApp did not accept the message' };
      }

      const chaser = buildChaserMessage({
        audience: 'client',
        firstName,
        role,
        message: text,
      });
      const sent = await this.sender.sendTemplate({ to, ...chaser });

      if (!sent) {
        return { sent: false, reason: TEMPLATE_NOT_SENT_REASON };
      }

      await this.logMessage({
        leadId: lead.id,
        direction: 'out',
        body: chaser.text,
        externalMessageId: sent.messageId,
      });

      return { sent: true, text: chaser.text };
    });
  }

  // Runs a file send in the lead's conversation and puts it in the transcript,
  // so the intake agent knows what the client is replying to
  async sendFileToLead({
    lead,
    description,
    send,
  }: {
    lead: WhatsappLeadEntity;
    description: string;
    send: () => Promise<{ messageId: string | null } | null>;
  }): Promise<LeadSendResult> {
    return this.withLeadLock(lead.phoneE164, async () => {
      if (!(await this.isLeadWindowOpen(lead))) {
        return { sent: false, reason: FILE_WINDOW_CLOSED_REASON };
      }

      const sent = await send();

      if (!sent) {
        return { sent: false, reason: 'WhatsApp rejected the file' };
      }

      await this.logMessage({
        leadId: lead.id,
        direction: 'out',
        body: description,
        externalMessageId: sent.messageId,
      });

      return { sent: true, text: description };
    });
  }

  private async isLeadWindowOpen(lead: WhatsappLeadEntity): Promise<boolean> {
    const lastInbound = await this.leadMessageRepository.findOne({
      where: { leadId: lead.id, direction: 'in' },
      order: { createdAt: 'DESC' },
    });

    if (isReplyWindowOpen(lastInbound?.createdAt)) {
      return true;
    }

    return (
      lead.workspaceId !== null &&
      isReplyWindowOpen(
        await this.agentMessageLogService.findLastClientInboundAt(
          lead.workspaceId,
          lead.phoneE164,
        ),
      )
    );
  }

  private withLeadLock<TResult>(
    phoneE164: string,
    callback: () => Promise<TResult>,
  ): Promise<TResult> {
    return this.cacheLockService.withLock(
      async () => {
        try {
          return await callback();
        } finally {
          await this.moveToChatMessages(phoneE164);
        }
      },
      `whatsapp-lead:${phoneE164}`,
      LEAD_LOCK_OPTIONS,
    );
  }

  // Once a role is sent, chatMessage holds the whole chat: recruiters read it
  // there and the bot remembers from there. It needs the contact and project a
  // role creates, so until then messages wait in the intake transcript.
  private async moveToChatMessages(phoneE164: string): Promise<void> {
    try {
      const lead = await this.leadRepository.findOne({ where: { phoneE164 } });

      // Someone with a login is logged by the client lane
      if (!lead?.workspaceId || lead.userWorkspaceId || lead.lane !== 'client') {
        return;
      }

      const { workspaceId } = lead;
      const role = await this.agentMessageLogService.findLatestClientRole(
        workspaceId,
        phoneE164,
      );

      if (!role) {
        return;
      }

      const messages = await this.leadMessageRepository.find({
        where: { leadId: lead.id },
        order: { createdAt: 'ASC' },
        take: MAX_MOVED_MESSAGES,
      });

      if (messages.length === 0) {
        return;
      }

      const movedIds =
        await this.agentMessageLogService.findCopiedLeadMessageIds(
          workspaceId,
          messages.map(({ id }) => id),
        );
      const agentPhone =
        this.sender.getAgentPhoneNumberId() || 'whatsapp-client-agent';

      for (const message of messages) {
        if (movedIds.has(message.id)) {
          continue;
        }

        const isInbound = message.direction === 'in';
        const chatMessageId = await this.agentMessageLogService.log({
          workspaceId,
          direction: isInbound ? 'in' : 'out',
          recruiterId: null,
          projectId: role.projectId,
          phoneFrom: isInbound ? phoneE164 : agentPhone,
          phoneTo: isInbound ? agentPhone : phoneE164,
          text: message.body,
          externalMessageId: message.externalMessageId,
          messageObj: {
            threadId: null,
            replyToMessageId: null,
            routedBy: 'agent',
            leadMessageId: message.id,
          },
          lane: 'client',
          clientContactId: role.clientContactId,
          createdAt: message.createdAt,
        });

        if (chatMessageId) {
          movedIds.add(message.id);
        }
      }

      // Only what is safely in chatMessage leaves intake
      if (movedIds.size > 0) {
        await this.leadMessageRepository.delete({ id: In([...movedIds]) });
      }
    } catch (error) {
      // The client already has their answer; the next message moves the rest
      this.logger.error(
        `Failed to move the WhatsApp intake chat to chatMessage: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // One message at a time per number: people send a CV and a text together, and
  // Meta redelivers webhooks, and either could create the records twice
  async handleUnknownNumber(input: LeadMessage): Promise<void> {
    await this.withLeadLock(input.phoneE164, () =>
      this.handleLeadMessage(input),
    );
  }

  private async handleLeadMessage({
    message,
    phoneE164,
    fromPhone,
    profileName,
  }: LeadMessage): Promise<void> {
    const lead = await this.findOrCreateLead(phoneE164);

    if (message.id && (await this.isAlreadyHandled(lead, message.id))) {
      return;
    }

    await this.forgetDeletedRole(lead);

    const media = extractMedia(message);

    await this.logMessage({
      leadId: lead.id,
      direction: 'in',
      body:
        [
          extractText(message),
          media ? `[${media.kind}: ${media.filename}]` : null,
          media?.caption,
        ]
          .filter(Boolean)
          .join('\n') || '[message]',
      externalMessageId: message.id ?? null,
    });

    const hasNewFile =
      media !== null && (media.kind === 'document' || media.kind === 'image');

    // Saved first, so a failure below does not lose the file
    if (hasNewFile && !(await this.saveTemporaryMedia(lead, media))) {
      await this.sendAndLog(
        lead,
        fromPhone,
        'I couldn’t save that file. Please try sending it again as a PDF or document.',
      );

      return;
    }

    const workspaceId = lead.workspaceId ?? this.requireIntakeWorkspaceId();
    const file = this.getStoredFile(lead);
    const reply = await this.whatsappLeadAgentService.runTurn({
      lead,
      messages: await this.buildMessages(lead, file),
      workspaceId,
      profileName:
        profileName?.trim().slice(0, MAX_PROFILE_NAME_LENGTH) || null,
      file,
      onSubmitted: async ({ lane, details, isFileSaved }) => {
        lead.stage = 'submitted';
        lead.lane = lane;
        lead.details = details || lead.details;
        lead.workspaceId = workspaceId;

        // Kept when attaching failed, so the only copy is not lost
        if (isFileSaved) {
          lead.fileBase64 = null;
        }

        await this.leadRepository.save(lead);
      },
    });

    await this.sendAndLog(lead, fromPhone, reply);
  }

  private async isAlreadyHandled(
    lead: WhatsappLeadEntity,
    externalMessageId: string,
  ): Promise<boolean> {
    if (
      await this.leadMessageRepository.findOne({
        where: { leadId: lead.id, externalMessageId },
      })
    ) {
      return true;
    }

    return (
      lead.workspaceId !== null &&
      (await this.agentMessageLogService.existsByExternalMessageId(
        lead.workspaceId,
        externalMessageId,
      ))
    );
  }

  // A recruiter can delete the role's records. The agent must then not be told
  // that a role was sent, because its tools no longer find one
  private async forgetDeletedRole(lead: WhatsappLeadEntity): Promise<void> {
    if (
      !lead.workspaceId ||
      lead.lane !== 'client' ||
      (await this.agentMessageLogService.findLatestClientRole(
        lead.workspaceId,
        lead.phoneE164,
      ))
    ) {
      return;
    }

    lead.stage = 'choose_lane';
    lead.lane = null;
    lead.details = null;
    await this.leadRepository.save(lead);
  }

  private async buildMessages(
    lead: WhatsappLeadEntity,
    file: { buffer: Buffer; filename: string } | null,
  ): Promise<ModelMessage[]> {
    const [waitingMessages, chatMessages] = await Promise.all([
      this.leadMessageRepository.find({
        where: { leadId: lead.id },
        order: { createdAt: 'DESC' },
        take: MAX_TRANSCRIPT_MESSAGES,
      }),
      lead.workspaceId
        ? this.agentMessageLogService.findClientMessages(
            lead.workspaceId,
            lead.phoneE164,
            MAX_TRANSCRIPT_MESSAGES,
          )
        : [],
    ]);
    const messages = [...waitingMessages, ...chatMessages]
      .sort(
        (first, second) =>
          new Date(second.createdAt).getTime() -
          new Date(first.createdAt).getTime(),
      )
      .slice(0, MAX_TRANSCRIPT_MESSAGES)
      .reverse()
      .map(
        ({ direction, body }): ModelMessage => ({
          role: direction === 'in' ? 'user' : 'assistant',
          content: body,
        }),
      );

    // Models expect the person to speak first
    while (messages[0]?.role === 'assistant') {
      messages.shift();
    }

    if (file) {
      messages.push({
        role: 'user',
        content: `[Text of the waiting file ${file.filename}]\n${await readLeadFileText(file)}`,
      });
    }

    return messages;
  }

  private getStoredFile(
    lead: WhatsappLeadEntity,
  ): { buffer: Buffer; filename: string; mimeType: string } | null {
    return lead.fileBase64 && lead.filename
      ? {
          buffer: Buffer.from(lead.fileBase64, 'base64'),
          filename: lead.filename,
          mimeType: lead.mimeType ?? 'application/octet-stream',
        }
      : null;
  }

  // The caller answers with a generic apology, and the lead keeps its stage, so
  // the next message picks up here once the setting is fixed
  private requireIntakeWorkspaceId(): string {
    const workspaceId = getIntakeWorkspaceId();

    if (!workspaceId) {
      throw new Error(
        'WHATSAPP_INTAKE_WORKSPACE_ID is not set to a workspace id: new WhatsApp clients and candidates cannot be saved',
      );
    }

    return workspaceId;
  }

  // Called after the person completes signup and their WhatsApp phone is bound.
  // The lead row stays for the lab transcript; only the temporary file is
  // cleared once it has been handed into the workspace.
  async getCompletedIntake(phoneE164: string): Promise<{
    lane: IntakeLane;
    details: string | null;
    file: { buffer: Buffer; filename: string; mimeType: string } | null;
  } | null> {
    const lead = await this.leadRepository.findOne({
      where: { phoneE164 },
    });

    if (!lead?.lane || lead.stage !== 'ready') {
      return null;
    }

    return {
      lane: lead.lane as IntakeLane,
      details: lead.details ?? null,
      file:
        lead.fileBase64 && lead.filename
          ? {
              buffer: Buffer.from(lead.fileBase64, 'base64'),
              filename: lead.filename,
              mimeType: lead.mimeType ?? 'application/octet-stream',
            }
          : null,
    };
  }

  async clearCompletedIntake(phoneE164: string): Promise<void> {
    const lead = await this.leadRepository.findOne({
      where: { phoneE164 },
    });

    if (!lead) {
      return;
    }

    lead.stage = 'handed_off';
    lead.fileBase64 = null;
    await this.leadRepository.save(lead);
  }

  // Stamps the workspace the phone was bound to, so the lab can show which
  // workspace an unknown number ended up in.
  async markBound({
    phoneE164,
    workspaceId,
    userWorkspaceId,
  }: {
    phoneE164: string;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    const lead = await this.leadRepository.findOne({
      where: { phoneE164 },
    });

    if (!lead) {
      return;
    }

    lead.workspaceId = workspaceId;
    lead.userWorkspaceId = userWorkspaceId;
    await this.leadRepository.save(lead);
  }

  // Unclassified numbers: leads that are not tied to a workspace yet.
  async listUnclassifiedLeads(): Promise<
    Array<{
      id: string;
      phoneE164: string;
      lane: string | null;
      stage: string;
      details: string | null;
      updatedAt: Date;
    }>
  > {
    const leads = await this.leadRepository.find({
      where: { workspaceId: IsNull() },
      order: { updatedAt: 'DESC' },
      take: 100,
    });

    return leads.map((lead) => ({
      id: lead.id,
      phoneE164: lead.phoneE164,
      lane: lead.lane,
      stage: lead.stage,
      details: lead.details,
      updatedAt: lead.updatedAt,
    }));
  }

  async getLeadTranscript(phoneE164: string): Promise<
    Array<{
      id: string;
      direction: string;
      body: string;
      externalMessageId: string | null;
      createdAt: Date;
    }>
  > {
    const lead = await this.findLeadByPhone(phoneE164);

    if (!lead) {
      return [];
    }

    return this.leadMessageRepository.find({
      where: { leadId: lead.id },
      order: { createdAt: 'ASC' },
    });
  }

  // The lab may pass a 10-digit number while the lead is stored with its
  // country code, so fall back to matching the last 10 digits.
  private async findLeadByPhone(
    phoneE164: string,
  ): Promise<WhatsappLeadEntity | null> {
    const exact = await this.leadRepository.findOne({
      where: { phoneE164 },
    });

    if (exact) {
      return exact;
    }

    const needle = phoneE164.replace(/\D/g, '').slice(-10);

    if (needle.length < 10) {
      return null;
    }

    const candidates = await this.leadRepository.find({
      order: { updatedAt: 'DESC' },
      take: 200,
    });

    return (
      candidates.find((lead) =>
        lead.phoneE164.replace(/\D/g, '').endsWith(needle),
      ) ?? null
    );
  }

  private async findOrCreateLead(
    phoneE164: string,
  ): Promise<WhatsappLeadEntity> {
    const existing = await this.leadRepository.findOne({
      where: { phoneE164 },
    });

    if (existing) {
      return existing;
    }

    return this.leadRepository.save(
      this.leadRepository.create({
        phoneE164,
        stage: 'choose_lane',
      }),
    );
  }

  private async logMessage({
    leadId,
    direction,
    body,
    externalMessageId,
  }: {
    leadId: string;
    direction: 'in' | 'out';
    body: string;
    externalMessageId: string | null;
  }): Promise<void> {
    await this.leadMessageRepository.save(
      this.leadMessageRepository.create({
        leadId,
        direction,
        body,
        externalMessageId,
      }),
    );
  }

  private async sendAndLog(
    lead: WhatsappLeadEntity,
    fromPhone: string,
    body: string,
  ): Promise<boolean> {
    const sent = await this.sender.sendText(fromPhone, body);

    for (const chunk of sent) {
      await this.logMessage({
        leadId: lead.id,
        direction: 'out',
        body: chunk.text,
        externalMessageId: chunk.messageId,
      });
    }

    return sent.length > 0;
  }

  private async saveTemporaryMedia(
    lead: WhatsappLeadEntity,
    media: NonNullable<ReturnType<typeof extractMedia>>,
  ): Promise<boolean> {
    const downloaded = await this.mediaService.downloadMedia(media.mediaId);

    if (!downloaded || downloaded.buffer.length > MAX_TEMP_FILE_BYTES) {
      return false;
    }

    lead.fileBase64 = downloaded.buffer.toString('base64');
    lead.filename = media.filename;
    lead.mimeType = downloaded.mimeType || media.mimeType;
    await this.leadRepository.save(lead);
    return true;
  }
}
