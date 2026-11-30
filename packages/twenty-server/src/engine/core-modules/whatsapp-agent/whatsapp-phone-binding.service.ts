import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';

import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { verifyWhatsappSignupRef } from './utils/whatsapp-signup-ref.util';

export type BindWhatsappPhoneResult =
  | { status: 'bound'; phoneE164: string }
  | { status: 'already-bound'; phoneE164: string }
  | { status: 'conflict'; phoneE164: string }
  | { status: 'invalid-ref' };

const POSTGRES_UNIQUE_VIOLATION = '23505';

const isUniqueViolation = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  (error as { code?: string }).code === POSTGRES_UNIQUE_VIOLATION;

@Injectable()
export class WhatsappPhoneBindingService {
  private readonly logger = new Logger(WhatsappPhoneBindingService.name);

  constructor(
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
  ) {}

  async bindPhoneToUserWorkspace({
    ref,
    sig,
    userWorkspaceId,
  }: {
    ref?: string | null;
    sig?: string | null;
    userWorkspaceId: string;
  }): Promise<BindWhatsappPhoneResult> {
    const phoneE164 = verifyWhatsappSignupRef({ ref, sig });

    if (!phoneE164) {
      return { status: 'invalid-ref' };
    }

    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { id: userWorkspaceId },
    });

    if (!userWorkspace) {
      return { status: 'invalid-ref' };
    }

    if (userWorkspace.whatsappPhoneE164 === phoneE164) {
      return { status: 'already-bound', phoneE164 };
    }

    const existingOwner = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164 },
    });

    if (existingOwner && existingOwner.id !== userWorkspaceId) {
      this.logger.warn(
        `WhatsApp phone ${phoneE164} is already bound to another user workspace`,
      );

      return { status: 'conflict', phoneE164 };
    }

    try {
      await this.userWorkspaceRepository.update(userWorkspaceId, {
        whatsappPhoneE164: phoneE164,
        whatsappConnectedAt: new Date(),
        whatsappStatus: 'ACTIVE',
        whatsappAgentNumberId:
          this.whatsappCloudSenderService.getAgentPhoneNumberId() || null,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        return { status: 'conflict', phoneE164 };
      }

      throw error;
    }

    // Confirmation is best-effort: a failed send must never undo the binding.
    await this.whatsappCloudSenderService
      .sendText(
        phoneE164,
        'Thanks for signing up — this WhatsApp is now connected to your Arxena workspace. Reply here anytime.',
      )
      .catch((error) => {
        this.logger.error(
          `WhatsApp binding confirmation failed: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });

    return { status: 'bound', phoneE164 };
  }
}
