import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import { getStoredNumberVariants } from 'twenty-shared/utils';

import { findPersonIdsByPhone } from 'src/engine/core-modules/arx-chat/utils/find-person-ids-by-phone.util';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export type LaneIdentity = {
  workspaceId: string;
  userWorkspace: UserWorkspaceEntity;
  // True when the phone is not bound to this userWorkspace and the identity
  // was inferred from a workspace tie (simulator mode only).
  simulated: boolean;
};

// Resolves who is speaking on a lane. The real path is the phone binding on
// userWorkspace. In simulator mode the lab can speak as any number that is
// tied to the workspace (a recruiter's workspaceMember phone, or a client
// contact), so the lane still runs without a pre-bound phone.
@Injectable()
export class WhatsappLaneIdentityService {
  private readonly logger = new Logger(WhatsappLaneIdentityService.name);

  constructor(
    @InjectRepository(UserWorkspaceEntity)
    private readonly userWorkspaceRepository: Repository<UserWorkspaceEntity>,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  async resolveRecruiter({
    phoneE164,
    allowSimulation,
  }: {
    phoneE164: string;
    allowSimulation: boolean;
  }): Promise<LaneIdentity | null> {
    const bindings = await this.userWorkspaceRepository.find({
      where: { whatsappPhoneE164: phoneE164 },
      order: { createdAt: 'ASC' },
    });

    for (const bound of bindings) {
      if (await this.isClientLogin(bound)) {
        continue;
      }

      return {
        workspaceId: bound.workspaceId,
        userWorkspace: bound,
        simulated: false,
      };
    }

    if (!allowSimulation) {
      return null;
    }

    const workspaceIds = await this.getWorkspaceIds();

    for (const workspaceId of workspaceIds) {
      const schema = getWorkspaceSchemaName(workspaceId);

      if (!(await this.hasColumn(schema, 'workspaceMember', 'phoneNumber'))) {
        continue;
      }

      const members: Array<{ userId: string }> = await this.dataSource
        .query(
          `SELECT "userId" FROM "${schema}"."workspaceMember"
           WHERE "deletedAt" IS NULL
             AND "phoneNumber" IS NOT NULL
             AND regexp_replace("phoneNumber", '\\D', '', 'g') = ANY($1::text[])
           LIMIT 1`,
          [getStoredNumberVariants(phoneE164)],
        )
        .catch(() => []);

      const userId = members[0]?.userId;

      if (!userId) {
        continue;
      }

      const userWorkspace = await this.userWorkspaceRepository.findOne({
        where: { userId, workspaceId },
      });

      if (userWorkspace) {
        return { workspaceId, userWorkspace, simulated: true };
      }
    }

    return null;
  }

  async resolveClient({
    phoneE164,
    allowSimulation,
  }: {
    phoneE164: string;
    allowSimulation: boolean;
  }): Promise<LaneIdentity | null> {
    const bindings = await this.userWorkspaceRepository.find({
      where: { whatsappPhoneE164: phoneE164 },
      order: { createdAt: 'ASC' },
    });
    const clientBindings: UserWorkspaceEntity[] = [];

    for (const binding of bindings) {
      if (await this.isClientLogin(binding)) {
        clientBindings.push(binding);
      }
    }

    // One phone can be bound in several workspaces. The client login is the
    // workspace they are a client of, so it wins over a recruiter binding.
    const bound = clientBindings[0] ?? bindings[0];

    if (bound) {
      return {
        workspaceId: bound.workspaceId,
        userWorkspace: bound,
        simulated: false,
      };
    }

    if (!allowSimulation) {
      return null;
    }

    const workspaceIds = await this.getWorkspaceIds();

    for (const workspaceId of workspaceIds) {
      const schema = getWorkspaceSchemaName(workspaceId);
      const personIds = await findPersonIdsByPhone({
        runQuery: (sql, parameters) => this.dataSource.query(sql, parameters),
        schema: `"${schema}"`,
        phone: phoneE164,
      }).catch(() => []);

      if (personIds.length === 0) {
        continue;
      }

      const contacts: Array<{
        userId: string | null;
        workspaceMemberId: string | null;
      }> = await this.dataSource
        .query(
          `SELECT cc."userId", cc."workspaceMemberId"
           FROM "${schema}"."_clientContact" cc
           WHERE cc."deletedAt" IS NULL
             AND cc."personId" = ANY($1::uuid[])
           ORDER BY (COALESCE(cc."userId", cc."workspaceMemberId", '') <> '') DESC,
                    cc."createdAt" ASC LIMIT 1`,
          [personIds],
        )
        .catch(() => []);

      let userId = contacts[0]?.userId ?? null;

      if (!userId && contacts[0]?.workspaceMemberId) {
        const members: Array<{ userId: string }> = await this.dataSource
          .query(
            `SELECT "userId" FROM "${schema}"."workspaceMember"
             WHERE "id" = $1 AND "deletedAt" IS NULL LIMIT 1`,
            [contacts[0].workspaceMemberId],
          )
          .catch(() => []);

        userId = members[0]?.userId ?? null;
      }

      if (!userId) {
        continue;
      }

      const userWorkspace = await this.userWorkspaceRepository.findOne({
        where: { userId, workspaceId },
      });

      if (userWorkspace) {
        return { workspaceId, userWorkspace, simulated: true };
      }
    }

    return null;
  }

  // A login that belongs to a client contact. An admin is a workspace owner,
  // who keeps the recruiter agent even when they are also a client contact.
  // to_jsonb, because older workspaces have no typeWorkspaceMember column.
  async isClientLogin({
    id,
    userId,
    workspaceId,
  }: Pick<
    UserWorkspaceEntity,
    'id' | 'userId' | 'workspaceId'
  >): Promise<boolean> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT wm.id
       FROM "${getWorkspaceSchemaName(workspaceId)}"."workspaceMember" wm
       WHERE wm."userId" = $1 AND wm."deletedAt" IS NULL
         AND to_jsonb(wm) ->> 'typeWorkspaceMember' = 'CLIENT_TYPE'
         AND NOT EXISTS (
           SELECT 1 FROM core."roleTarget" rt
           JOIN core."role" r ON r.id = rt."roleId"
           WHERE rt."userWorkspaceId" = $2 AND r."universalIdentifier" = $3
         )
       LIMIT 1`,
      [userId, id, STANDARD_ROLE.admin.universalIdentifier],
    );

    return rows.length > 0;
  }

  private async hasColumn(
    schema: string,
    table: string,
    column: string,
  ): Promise<boolean> {
    const rows: Array<{ exists: boolean }> = await this.dataSource
      .query(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_schema = $1 AND table_name = $2 AND column_name = $3
         ) AS exists`,
        [schema, table, column],
      )
      .catch(() => [{ exists: false }]);

    return rows[0]?.exists === true;
  }

  private async getWorkspaceIds(): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM core."workspace" WHERE "deletedAt" IS NULL`,
    );

    return rows.map((row) => row.id);
  }
}
