import { Injectable, Logger } from '@nestjs/common';

import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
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

const INTAKE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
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
type IntakeState = {
  stage: 'choose_lane' | 'candidate_cv' | 'client_details' | 'ready';
  lane?: IntakeLane;
  details?: string;
  filename?: string;
  mimeType?: string;
  fileBase64?: string;
  updatedAt: number;
};

@Injectable()
export class WhatsappLeadIntakeService {
  private readonly logger = new Logger(WhatsappLeadIntakeService.name);

  constructor(
    @InjectCacheStorage(CacheStorageNamespace.EngineWhatsappIntake)
    private readonly cache: CacheStorageService,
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
    const key = this.getKey(phoneE164);
    const state = await this.cache.get<IntakeState>(key);
    const text = (extractText(message) ?? '').trim();
    const media = extractMedia(message);

    if (state?.stage === 'ready' && state.lane) {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        await this.saveTemporaryMedia(key, state, media);
      } else if (text) {
        state.details = [state.details, text].filter(Boolean).join('\n');
        await this.save(key, state);
      }

      await this.sendRegistrationLink({
        phoneE164,
        fromPhone,
        lane: state.lane,
        details: state.details,
      });
      return;
    }

    if (!state) {
      const lane = await this.classifyLane(text);

      if (!lane) {
        await this.save(key, { stage: 'choose_lane', updatedAt: Date.now() });
        await this.sender.sendText(
          fromPhone,
          'Hi! Are you looking to hire, or are you looking for a new role?',
        );
        return;
      }

      await this.beginLane({ key, lane, message, text, phoneE164, fromPhone });
      return;
    }

    if (state.stage === 'choose_lane') {
      const lane = await this.classifyLane(text);

      if (!lane) {
        await this.sender.sendText(
          fromPhone,
          'Just to check, are you looking to hire or looking for a new role?',
        );
        return;
      }

      await this.beginLane({ key, lane, message, text, phoneE164, fromPhone });
      return;
    }

    if (state.stage === 'candidate_cv') {
      if (!media || (media.kind !== 'document' && media.kind !== 'image')) {
        await this.sender.sendText(
          fromPhone,
          'Please upload your CV as a PDF or document here, and I’ll send your registration link once I’ve received it.',
        );
        return;
      }

      const saved = await this.saveTemporaryMedia(key, state, media);

      if (!saved) {
        await this.sender.sendText(
          fromPhone,
          'I couldn’t save that file. Please try uploading the CV again as a PDF or document.',
        );
        return;
      }

      await this.sendRegistrationLink({
        phoneE164,
        fromPhone,
        lane: 'candidate',
        details: state.details,
      });
      return;
    }

    if (state.stage === 'client_details') {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        const saved = await this.saveTemporaryMedia(key, state, media);

        if (!saved) {
          await this.sender.sendText(
            fromPhone,
            'I couldn’t save that file. Please try uploading the job description again, or describe the role here.',
          );
          return;
        }
      } else if (text) {
        state.details = text;
        state.updatedAt = Date.now();
        await this.save(key, state);
      } else {
        await this.sender.sendText(
          fromPhone,
          'Please upload the job description if you have one, or describe the role you’re hiring for.',
        );
        return;
      }

      await this.sendRegistrationLink({
        phoneE164,
        fromPhone,
        lane: 'client',
        details: state.details,
      });
    }
  }

  // Called after the person completes signup and their WhatsApp phone is bound.
  // Keep the intake available for the workspace handoff, then expire it after
  // 30 days if it has not been consumed by a downstream onboarding step.
  async getCompletedIntake(phoneE164: string): Promise<{
    lane: IntakeLane;
    details: string | null;
    file: { buffer: Buffer; filename: string; mimeType: string } | null;
  } | null> {
    const state = await this.cache.get<IntakeState>(this.getKey(phoneE164));

    if (!state?.lane || state.stage !== 'ready') {
      return null;
    }

    return {
      lane: state.lane,
      details: state.details ?? null,
      file:
        state.fileBase64 && state.filename
          ? {
              buffer: Buffer.from(state.fileBase64, 'base64'),
              filename: state.filename,
              mimeType: state.mimeType ?? 'application/octet-stream',
            }
          : null,
    };
  }

  async clearCompletedIntake(phoneE164: string): Promise<void> {
    await this.cache.del(this.getKey(phoneE164));
  }

  private async beginLane({
    key,
    lane,
    message,
    text,
    phoneE164,
    fromPhone,
  }: {
    key: string;
    lane: IntakeLane;
    message: WhatsappInboundMessage;
    text: string;
    phoneE164: string;
    fromPhone: string;
  }): Promise<void> {
    const state: IntakeState = {
      stage: lane === 'candidate' ? 'candidate_cv' : 'client_details',
      lane,
      updatedAt: Date.now(),
    };
    const media = extractMedia(message);

    if (text && (lane === 'candidate' || isSubstantiveRoleDescription(text))) {
      state.details = text;
    }
    await this.save(key, state);

    if (lane === 'candidate') {
      if (media && (media.kind === 'document' || media.kind === 'image')) {
        if (await this.saveTemporaryMedia(key, state, media)) {
          await this.sendRegistrationLink({
            phoneE164,
            fromPhone,
            lane,
            details: state.details,
          });
          return;
        }
      }

      await this.sender.sendText(
        fromPhone,
        'Great — please upload your CV here as a PDF or document. I’ll confirm receipt and then send you the registration link.',
      );
      return;
    }

    if (media && (media.kind === 'document' || media.kind === 'image')) {
      if (await this.saveTemporaryMedia(key, state, media)) {
        await this.sendRegistrationLink({
          phoneE164,
          fromPhone,
          lane,
          details: state.details,
        });
        return;
      }
    }

    if (text && isSubstantiveRoleDescription(text)) {
      await this.sender.sendText(
        fromPhone,
        'Thanks — I’ve noted the role details. If you have a job description, you can upload it here; otherwise I’ll send the workspace registration link now.',
      );
      await this.sendRegistrationLink({
        phoneE164,
        fromPhone,
        lane,
        details: state.details,
      });
      return;
    }

    await this.sender.sendText(
      fromPhone,
      'Please upload the job description if you have one, or describe the role you’re hiring for.',
    );
  }

  private async saveTemporaryMedia(
    key: string,
    state: IntakeState,
    media: NonNullable<ReturnType<typeof extractMedia>>,
  ): Promise<boolean> {
    const downloaded = await this.mediaService.downloadMedia(media.mediaId);

    if (!downloaded || downloaded.buffer.length > MAX_TEMP_FILE_BYTES) {
      return false;
    }

    state.fileBase64 = downloaded.buffer.toString('base64');
    state.filename = media.filename;
    state.mimeType = downloaded.mimeType || media.mimeType;
    state.updatedAt = Date.now();
    await this.save(key, state);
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
    phoneE164,
    fromPhone,
    lane,
    details,
  }: {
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
    const key = this.getKey(phoneE164);
    const state = (await this.cache.get<IntakeState>(key)) ?? {
      stage: 'ready' as const,
      updatedAt: Date.now(),
    };
    state.stage = 'ready';
    state.lane = lane;
    if (details) state.details = details;
    state.updatedAt = Date.now();
    await this.save(key, state);

    if (!frontendUrl || !signupRef) {
      await this.sender.sendText(
        fromPhone,
        'Thanks — I’ve saved your details. Arxena is invite-only right now; please ask your admin for an invite.',
      );
      return;
    }

    const signupUrl = buildWhatsappSignupUrl({ frontendUrl, signupRef });
    const receipt = state.filename
      ? `I’ve received ${state.filename} and saved it temporarily.`
      : details
        ? 'I’ve noted the role details.'
        : 'Thanks for sharing that.';
    const nextStep =
      lane === 'client'
        ? 'Create your Arxena workspace here. After you finish signup, this WhatsApp will be connected and your intake will be handed into the workspace.'
        : 'Sign up or sign in here. After you finish signup, this WhatsApp will be connected and your CV will be handed into the workspace.';
    await this.sender.sendText(
      fromPhone,
      `${receipt} ${nextStep}\n\n${signupUrl}`,
    );
  }

  private async save(key: string, state: IntakeState): Promise<void> {
    await this.cache.set(key, state, INTAKE_TTL_MS);
  }

  private getKey(phoneE164: string): string {
    return `wa-intake:${phoneE164.replace(/\D/g, '')}`;
  }
}
