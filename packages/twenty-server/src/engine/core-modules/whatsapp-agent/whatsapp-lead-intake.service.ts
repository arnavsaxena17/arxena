import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { IsNull, Repository } from 'typeorm';

import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { WhatsappLeadEntity } from './entities/whatsapp-lead.entity';
import { WhatsappLeadMessageEntity } from './entities/whatsapp-lead-message.entity';
import {
  buildWhatsappSignupUrl,
  createClientWhatsappSignupRef,
  createWhatsappSignupRef,
} from './utils/whatsapp-signup-ref.util';
import {
  extractMedia,
  extractText,
  type WhatsappInboundMessage,
} from './utils/whatsapp-agent-reply.util';

const DECISION_TIMEOUT_MS = 3_000;
const MIN_CONFIDENCE = 0.6;
const CANDIDATE = 'candidate';
const CLIENT = 'client';
const MAX_TEMP_FILE_BYTES = 20 * 1024 * 1024;

const isSubstantiveRoleDescription = (text: string): boolean =>
  text.trim().length > 45 &&
  !/^(?:i(?:'m| am)?\s+)?(?:looking to hire|hiring|hire|recruiting|want to hire)\b/i.test(
    text.trim(),
  );

const inferClearLane = (text: string): IntakeLane | null => {
  const normalized = text.toLowerCase();
  const candidate =
    /\b(looking for|seeking|want|need)\b.{0,30}\b(job|role|position|work|employment)\b/.test(
      normalized,
    ) || /\b(i am|i'm)\s+(a )?candidate\b/.test(normalized);
  const client =
    /\b(looking to hire|want to hire|need to hire|hiring|recruiting|open role|job description)\b/.test(
      normalized,
    ) ||
    /\b(i am|i'm)\s+(a )?(client|employer|hiring manager)\b/.test(normalized);

  return candidate === client ? null : candidate ? 'candidate' : 'client';
};

type IntakeLane = 'candidate' | 'client';

// Unknown numbers run lead intake before any workspace exists, so the state
// lives in core (whatsappLead / whatsappLeadMessage) rather than a workspace
// schema or the cache. Once the phone is bound to a userWorkspace the lead is
// stamped with the workspace and handed off.
@Injectable()
export class WhatsappLeadIntakeService {
  private readonly logger = new Logger(WhatsappLeadIntakeService.name);

  constructor(
    @InjectRepository(WhatsappLeadEntity)
    private readonly leadRepository: Repository<WhatsappLeadEntity>,
    @InjectRepository(WhatsappLeadMessageEntity)
    private readonly leadMessageRepository: Repository<WhatsappLeadMessageEntity>,
    private readonly decisionsService: DecisionsService,
    private readonly mediaService: WhatsappAgentMediaService,
    private readonly sender: WhatsappCloudSenderService,
  ) {}

  async handleUnknownNumber({
    message,
    phoneE164,
    fromPhone,
  }: {
    message: WhatsappInboundMessage;
    phoneE164: string;
    fromPhone: string;
  }): Promise<void> {
    const lead = await this.findOrCreateLead(phoneE164);
    const text = (extractText(message) ?? '').trim();
    const media = extractMedia(message);

    await this.logMessage({
      leadId: lead.id,
      direction: 'in',
      body:
        text || (media ? `[${media.kind}: ${media.filename}]` : '[message]'),
      externalMessageId: message.id ?? null,
    });

    if (lead.stage === 'ready' && lead.lane) {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        await this.saveTemporaryMedia(lead, media);
      } else if (text) {
        lead.details = [lead.details, text].filter(Boolean).join('\n');
        await this.leadRepository.save(lead);
      }

      await this.sendRegistrationLink({
        lead,
        phoneE164,
        fromPhone,
        lane: lead.lane as IntakeLane,
        details: lead.details ?? undefined,
      });
      return;
    }

    if (lead.stage === 'choose_lane') {
      const lane = await this.classifyLane(text);

      if (!lane) {
        await this.sendAndLog(
          lead,
          fromPhone,
          'Hi! Are you looking to hire, or are you looking for a new role?',
        );
        return;
      }

      await this.beginLane({ lead, lane, message, text, phoneE164, fromPhone });
      return;
    }

    if (lead.stage === 'candidate_cv') {
      if (!media || (media.kind !== 'document' && media.kind !== 'image')) {
        await this.sendAndLog(
          lead,
          fromPhone,
          'Please upload your CV as a PDF or document here, and I’ll send your registration link once I’ve received it.',
        );
        return;
      }

      const saved = await this.saveTemporaryMedia(lead, media);

      if (!saved) {
        await this.sendAndLog(
          lead,
          fromPhone,
          'I couldn’t save that file. Please try uploading the CV again as a PDF or document.',
        );
        return;
      }

      await this.sendRegistrationLink({
        lead,
        phoneE164,
        fromPhone,
        lane: 'candidate',
        details: lead.details ?? undefined,
      });
      return;
    }

    if (lead.stage === 'client_details') {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        const saved = await this.saveTemporaryMedia(lead, media);

        if (!saved) {
          await this.sendAndLog(
            lead,
            fromPhone,
            'I couldn’t save that file. Please try uploading the job description again, or describe the role here.',
          );
          return;
        }
      } else if (text) {
        lead.details = text;
        await this.leadRepository.save(lead);
      } else {
        await this.sendAndLog(
          lead,
          fromPhone,
          'Please upload the job description if you have one, or describe the role you’re hiring for.',
        );
        return;
      }

      await this.sendRegistrationLink({
        lead,
        phoneE164,
        fromPhone,
        lane: 'client',
        details: lead.details ?? undefined,
      });
    }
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
  ): Promise<void> {
    const sent = await this.sender.sendText(fromPhone, body);

    for (const chunk of sent) {
      await this.logMessage({
        leadId: lead.id,
        direction: 'out',
        body: chunk.text,
        externalMessageId: chunk.messageId,
      });
    }
  }

  private async beginLane({
    lead,
    lane,
    message,
    text,
    phoneE164,
    fromPhone,
  }: {
    lead: WhatsappLeadEntity;
    lane: IntakeLane;
    message: WhatsappInboundMessage;
    text: string;
    phoneE164: string;
    fromPhone: string;
  }): Promise<void> {
    lead.stage = lane === 'candidate' ? 'candidate_cv' : 'client_details';
    lead.lane = lane;

    const media = extractMedia(message);

    if (text && (lane === 'candidate' || isSubstantiveRoleDescription(text))) {
      lead.details = text;
    }
    await this.leadRepository.save(lead);

    if (lane === 'candidate') {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        if (await this.saveTemporaryMedia(lead, media)) {
          await this.sendRegistrationLink({
            lead,
            phoneE164,
            fromPhone,
            lane,
            details: lead.details ?? undefined,
          });
          return;
        }
      }

      await this.sendAndLog(
        lead,
        fromPhone,
        'Great — please upload your CV here as a PDF or document. I’ll confirm receipt and then send you the registration link.',
      );
      return;
    }

    if (media && (media.kind === 'document' || media.kind === 'image')) {
      if (await this.saveTemporaryMedia(lead, media)) {
        await this.sendRegistrationLink({
          lead,
          phoneE164,
          fromPhone,
          lane,
          details: lead.details ?? undefined,
        });
        return;
      }
    }

    if (text && isSubstantiveRoleDescription(text)) {
      await this.sendAndLog(
        lead,
        fromPhone,
        'Thanks — I’ve noted the role details. If you have a job description, you can upload it here; otherwise I’ll send the workspace registration link now.',
      );
      await this.sendRegistrationLink({
        lead,
        phoneE164,
        fromPhone,
        lane,
        details: lead.details ?? undefined,
      });
      return;
    }

    await this.sendAndLog(
      lead,
      fromPhone,
      'Please upload the job description if you have one, or describe the role you’re hiring for.',
    );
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

  private async classifyLane(text: string): Promise<IntakeLane | null> {
    if (!text) return null;

    const deterministicLane = inferClearLane(text);

    if (!this.decisionsService.isConfigured()) return deterministicLane;

    let timeout: ReturnType<typeof setTimeout> | undefined;

    try {
      const result = await Promise.race([
        this.decisionsService.evaluate({
          state: { message: text },
          questions: {
            lane: {
              type: 'choice',
              instructions:
                'Classify what the person wants from Arxena. A person looking for a new job or role is a candidate. A person hiring, recruiting, or describing an open role is a client.',
              criteria: {
                [CANDIDATE]: 'The person is looking for a new role or job.',
                [CLIENT]: 'The person wants to hire or recruit for a role.',
              },
            },
          },
        }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('WhatsApp intake decision timed out')),
            DECISION_TIMEOUT_MS,
          );
        }),
      ]);
      const answer = result.answers.lane;

      if (!answer || answer.type !== 'choice') return deterministicLane;
      const confidence = answer.probabilities[answer.choice] ?? 0;
      if (confidence < MIN_CONFIDENCE) return deterministicLane;
      return answer.choice === CANDIDATE
        ? 'candidate'
        : answer.choice === CLIENT
          ? 'client'
          : deterministicLane;
    } catch (error) {
      this.logger.warn(
        `WhatsApp intake lane decision failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return deterministicLane;
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  private async sendRegistrationLink({
    lead,
    phoneE164,
    fromPhone,
    lane,
    details,
  }: {
    lead: WhatsappLeadEntity;
    phoneE164: string;
    fromPhone: string;
    lane: IntakeLane;
    details?: string;
  }): Promise<void> {
    const frontendUrl = process.env.FRONTEND_URL?.trim();
    const signupRef =
      lane === 'client'
        ? createClientWhatsappSignupRef({ phoneE164 })
        : createWhatsappSignupRef(phoneE164);

    lead.stage = 'ready';
    lead.lane = lane;
    if (details) lead.details = details;
    await this.leadRepository.save(lead);

    if (!frontendUrl || !signupRef) {
      await this.sendAndLog(
        lead,
        fromPhone,
        'Thanks — I’ve saved your details. Arxena is invite-only right now; please ask your admin for an invite.',
      );
      return;
    }

    const signupUrl = buildWhatsappSignupUrl({ frontendUrl, signupRef });
    const receipt = lead.filename
      ? `I’ve received ${lead.filename} and saved it temporarily.`
      : details
        ? 'I’ve noted the role details.'
        : 'Thanks for sharing that.';
    const nextStep =
      lane === 'client'
        ? 'Create your Arxena workspace here. After you finish signup, this WhatsApp will be connected and your intake will be handed into the workspace.'
        : 'Sign up or sign in here. After you finish signup, this WhatsApp will be connected and your CV will be handed into the workspace.';
    await this.sendAndLog(
      lead,
      fromPhone,
      `${receipt} ${nextStep}\n\n${signupUrl}`,
    );
  }
}
