import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import {
  verifyWhatsappSignupRefPayload,
  type WhatsappSignupRefPayload,
} from './utils/whatsapp-signup-ref.util';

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
    @InjectDataSource()
    private readonly dataSource: DataSource,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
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
    const payload = verifyWhatsappSignupRefPayload({ ref, sig });

    if (!payload) {
      return { status: 'invalid-ref' };
    }

    const phoneE164 = payload.phoneE164;

    const userWorkspace = await this.userWorkspaceRepository.findOne({
      where: { id: userWorkspaceId },
    });

    if (!userWorkspace) {
      return { status: 'invalid-ref' };
    }

    if (userWorkspace.whatsappPhoneE164 === phoneE164) {
      return { status: 'already-bound', phoneE164 };
    }

    // A person can be a recruiter in workspace A and a client in workspace B
    // with the same phone. The conflict check is scoped to this workspace so
    // the lane resolver can disambiguate by message text.
    const existingOwner = await this.userWorkspaceRepository.findOne({
      where: {
        whatsappPhoneE164: phoneE164,
        workspaceId: userWorkspace.workspaceId,
      },
    });

    if (existingOwner && existingOwner.id !== userWorkspaceId) {
      this.logger.warn(
        `WhatsApp phone ${phoneE164} is already bound to another user workspace in workspace ${userWorkspace.workspaceId}`,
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

    if (payload.role === 'client') {
      await this.provisionClientContact({
        payload,
        workspaceId: userWorkspace.workspaceId,
        userId: userWorkspace.userId,
      }).catch((error) => {
        this.logger.error(
          `Client contact provisioning failed for ${phoneE164}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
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

  // A client signup ref carries the workspace and optional company/project.
  // Provisioning creates the CLIENT_TYPE workspace member and the clientContact
  // role record so the lane resolver and client tools can find the contact.
  private async provisionClientContact({
    payload,
    workspaceId,
    userId,
  }: {
    payload: WhatsappSignupRefPayload;
    workspaceId: string;
    userId: string;
  }): Promise<void> {
    if (payload.role !== 'client' || !payload.workspaceId) {
      return;
    }

    if (payload.workspaceId !== workspaceId) {
      this.logger.warn(
        `Client signup ref workspace ${payload.workspaceId} does not match bound workspace ${workspaceId}`,
      );

      return;
    }

    const schema = getWorkspaceSchemaName(workspaceId);
    const authContext = buildSystemAuthContext(workspaceId);

    await this.globalWorkspaceOrmManager.executeInWorkspaceContext(async () => {
      const workspaceMemberRepository =
        await this.globalWorkspaceOrmManager.getRepository(
          workspaceId,
          'workspaceMember',
          { shouldBypassPermissionChecks: true },
        );

      const existingMembers = await workspaceMemberRepository.find({
        where: { userId },
      });

      let workspaceMemberId = existingMembers[0]?.id ?? null;

      if (!workspaceMemberId) {
        const inserted = await workspaceMemberRepository.insert({
          name: { firstName: null, lastName: null },
          colorScheme: 'System',
          userId,
          typeWorkspaceMember: 'CLIENT_TYPE',
        });

        workspaceMemberId = inserted.identifiers[0]?.id ?? null;
      } else {
        await workspaceMemberRepository.update(
          { id: workspaceMemberId },
          { typeWorkspaceMember: 'CLIENT_TYPE' },
        );
      }

      const existingContacts: Array<{ id: string }> =
        await this.dataSource.query(
          `SELECT id FROM "${schema}"."_clientContact"
           WHERE "workspaceMemberId" = $1 AND "deletedAt" IS NULL LIMIT 1`,
          [workspaceMemberId],
        );

      if (existingContacts.length > 0) {
        return;
      }

      const personRows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT id FROM "${schema}".person
         WHERE "phonesPrimaryPhoneNumber" ILIKE $1 AND "deletedAt" IS NULL
         ORDER BY "createdAt" ASC LIMIT 1`,
        [`%${payload.phoneE164.replace(/\D/g, '').slice(-10)}%`],
      );

      let personId = personRows[0]?.id ?? null;

      if (!personId) {
        const createdPerson: Array<{ id: string }> =
          await this.dataSource.query(
            `INSERT INTO "${schema}".person
               ("phonesPrimaryPhoneNumber", "createdBySource", "updatedBySource")
             VALUES ($1, 'MANUAL', 'MANUAL')
             RETURNING id`,
            [payload.phoneE164],
          );

        personId = createdPerson[0]?.id ?? null;
      }

      if (!personId) {
        return;
      }

      await this.dataSource.query(
        `INSERT INTO "${schema}"."_clientContact"
           ("personId", "companyId", "projectId", "userId", "workspaceMemberId",
            "canShareRequirements", "canViewShortlists", "canGiveFeedback", "canSeeEndClient",
            "createdBySource", "updatedBySource")
         VALUES ($1, $2, $3, $4, $5, true, true, true, false, 'MANUAL', 'MANUAL')`,
        [
          personId,
          payload.companyId,
          payload.projectId,
          userId,
          workspaceMemberId,
        ],
      );
    }, authContext);
  }
}
