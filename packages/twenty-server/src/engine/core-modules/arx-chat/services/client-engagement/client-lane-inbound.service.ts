import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceQueryService } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.service';
import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';

// Phone numbers are stored with and without country codes, so match on the
// last 10 digits the same way the candidate lookup does.

type ClientContactRow = {
  id: string;
  workspaceMemberId: string | null;
};

// A client contact is reachable on WhatsApp when they have a workspace member
// (CLIENT_TYPE) or a bound userWorkspace phone. The contact row itself is the
// role record; the phone binding lives on core userWorkspace.
@Injectable()
export class ClientLaneInboundService {
  private readonly logger = new Logger(ClientLaneInboundService.name);

  constructor(
    private readonly workspaceQueryService: WorkspaceQueryService,
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
  ) {}

  // True when the sender phone belongs to a client contact in any workspace.
  async isClientPhone({
    phoneNumber,
    phoneNumberId,
    projectId,
    workspaceId,
    scanAllWorkspaces,
  }: {
    phoneNumber?: string | null;
    phoneNumberId?: string | null;
    projectId?: string | null;
    workspaceId?: string | null;
    scanAllWorkspaces?: boolean;
  }): Promise<boolean> {
    const digits = (phoneNumber ?? '').replace(/\D/g, '');

    if (digits === '') {
      return false;
    }

    const workspaceIds = workspaceId
      ? [workspaceId]
      : scanAllWorkspaces
        ? await this.workspaceQueryService.getWorkspaces()
        : await this.workspaceQueryService.findWorkspaceIdsByWhatsappIdentifiers({
          phoneNumberId,
          phoneNumber,
        });

    if (workspaceIds.length === 0) {
      return false;
    }

    const results =
      await this.workspaceQueryService.executeQueryAcrossWorkspaces(
        async (workspaceId, dataSourceSchema) => {
          const personIds = await findPersonIdsByPhone({
            runQuery: (sql, parameters) =>
              this.workspaceQueryService.executeWorkspaceRawQuery(
                sql,
                parameters,
                workspaceId,
              ),
            schema: dataSourceSchema,
            phone: digits,
          });

          if (personIds.length === 0) {
            return null;
          }

          const rows =
            (await this.workspaceQueryService.executeWorkspaceRawQuery(
              `SELECT cc."id", cc."workspaceMemberId"
             FROM ${dataSourceSchema}."_clientContact" cc
             WHERE cc."deletedAt" IS NULL
               AND ($2::uuid IS NULL OR cc."projectId" = $2 OR EXISTS (
                 SELECT 1 FROM ${dataSourceSchema}."_project" p
                 WHERE p."id" = $2 AND p."primaryClientContactId" = cc."id"
               ))
               AND cc."personId" = ANY($1::uuid[])
             LIMIT 50`,
              [personIds, projectId ?? null],
              workspaceId,
            )) as ClientContactRow[];

          if (rows.length === 0) {
            return null;
          }

          return (await this.isWorkspaceOwnerPhone(digits, workspaceId))
            ? null
            : workspaceId;
        },
        { requiredTable: '_clientContact', workspaceIds },
      );

    const matched = results.some((result) => result !== null);

    if (matched) {
      this.logger.log(
        `Inbound phone ${digits} belongs to a client contact; keeping it on the client lane`,
      );
    }

    return matched;
  }

  // Someone who signed up as a client and created their own workspace is both
  // its admin and a client contact in it. They keep the recruiter agent there.
  private async isWorkspaceOwnerPhone(
    digits: string,
    workspaceId: string,
  ): Promise<boolean> {
    const rows: Array<{ id: string }> =
      await this.userWorkspaceRepository.query(
        `SELECT uw.id
         FROM core."userWorkspace" uw
         JOIN core."roleTarget" rt
           ON rt."userWorkspaceId" = uw.id AND rt."workspaceId" = uw."workspaceId"
         JOIN core."role" r ON r.id = rt."roleId"
         WHERE uw."whatsappPhoneE164" = $1 AND uw."workspaceId" = $2
           AND uw."deletedAt" IS NULL AND r."universalIdentifier" = $3
         LIMIT 1`,
        [`+${digits}`, workspaceId, STANDARD_ROLE.admin.universalIdentifier],
      );

    return rows.length > 0;
  }
}
