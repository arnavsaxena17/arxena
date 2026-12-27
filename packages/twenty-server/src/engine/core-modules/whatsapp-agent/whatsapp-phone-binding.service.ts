import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { type ExtendedUIMessage } from 'twenty-shared/ai';
import { FieldActorSource } from 'twenty-shared/types';
import { DataSource, In, Repository } from 'typeorm';

import { ensureClientContactOnProject } from 'src/engine/core-modules/client-agent/utils/ensure-client-contact-on-project.util';
import { CLIENT_CONTACT_SWITCH_DEFAULTS } from 'src/engine/core-modules/client-agent/constants/client-contact-switch-defaults.constant';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { AgentChatService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat.service';
import { UserRoleService } from 'src/engine/metadata-modules/user-role/user-role.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappLeadIntakeService } from './whatsapp-lead-intake.service';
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
    private readonly personResolverService: PersonResolverService,
    private readonly userRoleService: UserRoleService,
    @Optional()
    private readonly whatsappLeadIntakeService?: WhatsappLeadIntakeService,
    @Optional()
    private readonly whatsappAgentMediaService?: WhatsappAgentMediaService,
    @Optional()
    private readonly agentChatService?: AgentChatService,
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
        userWorkspaceId,
      }).catch((error) => {
        this.logger.error(
          `Client contact provisioning failed for ${phoneE164}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
    }

    if (this.whatsappLeadIntakeService) {
      await this.whatsappLeadIntakeService
        .markBound({
          phoneE164,
          workspaceId: userWorkspace.workspaceId,
          userWorkspaceId,
        })
        .catch((error) => {
          this.logger.error(
            `WhatsApp lead workspace stamp failed for ${phoneE164}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        });

      await this.handoffCompletedIntake({
        phoneE164,
        workspaceId: userWorkspace.workspaceId,
        userWorkspaceId,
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
    userWorkspaceId,
  }: {
    payload: WhatsappSignupRefPayload;
    workspaceId: string;
    userId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    if (payload.role !== 'client') {
      return;
    }

    if (payload.workspaceId && payload.workspaceId !== workspaceId) {
      this.logger.warn(
        `Client signup ref workspace ${payload.workspaceId} does not match bound workspace ${workspaceId}`,
      );

      return;
    }

    // First, so a failure further down never leaves the login with the
    // default member role, which can read every record
    await this.assignClientRole({ workspaceId, userWorkspaceId });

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
      } else if (payload.workspaceId) {
        // A client joining an existing workspace uses the client member type.
        // Someone creating a new workspace keeps the owner/admin member type
        // while receiving a client contact record for lane routing.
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

      const { personId } = await this.personResolverService.resolveOne({
        workspaceId,
        identity: { phone: payload.phoneE164 },
      });

      if (!personId) {
        return;
      }

      // A recruiter may have added this person before they signed up, once for
      // each of their projects, so the login goes on all of those rows
      const claimedContacts: Array<{ id: string }> =
        await this.dataSource.query(
          `SELECT id FROM "${schema}"."_clientContact"
           WHERE "personId" = $1
             AND ("companyId" IS NOT DISTINCT FROM $2::uuid OR "projectId" = $3::uuid)
             AND COALESCE("workspaceMemberId", '') = '' AND "deletedAt" IS NULL
           ORDER BY "createdAt" ASC`,
          [personId, payload.companyId, payload.projectId],
        );

      const clientContactRepository =
        await this.globalWorkspaceOrmManager.getRepository(
          workspaceId,
          'clientContact',
          { shouldBypassPermissionChecks: true },
        );

      if (claimedContacts.length > 0) {
        await clientContactRepository.update(
          { id: In(claimedContacts.map(({ id }) => id)) },
          { userId, workspaceMemberId },
        );

        if (payload.projectId) {
          await ensureClientContactOnProject({
            globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
            workspaceId,
            clientContactId: claimedContacts[0].id,
            projectId: payload.projectId,
          });
        }

        return;
      }

      const actor = {
        source: FieldActorSource.MANUAL,
        name: 'System',
        workspaceMemberId: null,
        context: {},
      };

      await clientContactRepository.insert({
        personId,
        companyId: payload.companyId,
        projectId: payload.projectId,
        userId,
        workspaceMemberId,
        otherFields: CLIENT_CONTACT_SWITCH_DEFAULTS,
        createdBy: actor,
        updatedBy: actor,
      });
    }, authContext);
  }

  private async assignClientRole({
    workspaceId,
    userWorkspaceId,
  }: {
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    const currentRoles = await this.userRoleService.getRolesByUserWorkspaces({
      userWorkspaceIds: [userWorkspaceId],
      workspaceId,
    });
    const isWorkspaceOwner = (currentRoles.get(userWorkspaceId) ?? []).some(
      (role) =>
        role.universalIdentifier === STANDARD_ROLE.admin.universalIdentifier,
    );

    if (isWorkspaceOwner) {
      return;
    }

    const clientRoles: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM core."role"
       WHERE "workspaceId" = $1 AND "universalIdentifier" = $2 LIMIT 1`,
      [workspaceId, STANDARD_ROLE.client.universalIdentifier],
    );

    if (!clientRoles[0]) {
      throw new Error(
        `Workspace ${workspaceId} has no Client role; run the workspace upgrade`,
      );
    }

    await this.userRoleService.assignRoleToManyUserWorkspace({
      workspaceId,
      userWorkspaceIds: [userWorkspaceId],
      roleId: clientRoles[0].id,
    });
  }

  private async handoffCompletedIntake({
    phoneE164,
    workspaceId,
    userWorkspaceId,
  }: {
    phoneE164: string;
    workspaceId: string;
    userWorkspaceId: string;
  }): Promise<void> {
    if (
      !this.whatsappLeadIntakeService ||
      !this.whatsappAgentMediaService ||
      !this.agentChatService
    ) {
      return;
    }

    const intake =
      await this.whatsappLeadIntakeService.getCompletedIntake(phoneE164);

    if (!intake) return;

    try {
      const fileAttachment = intake.file
        ? await this.whatsappAgentMediaService.storeAsAgentChatFile({
            buffer: intake.file.buffer,
            filename: intake.file.filename,
            workspaceId,
          })
        : null;
      const thread = await this.agentChatService.createThread({
        userWorkspaceId,
        workspaceId,
        title:
          intake.lane === 'client'
            ? 'WhatsApp hiring enquiry'
            : 'WhatsApp candidate registration',
        lane: intake.lane === 'client' ? 'client' : 'recruiter',
      });
      const parts: ExtendedUIMessage['parts'] = [
        {
          type: 'text',
          text:
            intake.details ??
            (intake.lane === 'client'
              ? 'New client enquiry received over WhatsApp.'
              : 'Candidate CV received over WhatsApp.'),
        },
        ...(fileAttachment
          ? [
              {
                type: 'file' as const,
                mediaType: intake.file?.mimeType ?? 'application/octet-stream',
                filename: fileAttachment.filename,
                url: '',
                fileId: fileAttachment.id,
              },
            ]
          : []),
      ];

      await this.agentChatService.addMessage({
        threadId: thread.id,
        workspaceId,
        uiMessage: { role: 'user', parts },
      });
      await this.whatsappLeadIntakeService.clearCompletedIntake(phoneE164);
    } catch (error) {
      this.logger.error(
        `WhatsApp signup intake handoff failed for ${phoneE164}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
