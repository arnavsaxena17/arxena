import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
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
    const bound = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164 },
    });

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

    const needle = phoneE164.replace(/\D/g, '').slice(-10);

    if (needle.length < 10) {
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
             AND regexp_replace("phoneNumber", '\\D', '', 'g') LIKE $1
           LIMIT 1`,
          [`%${needle}%`],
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
    const bound = await this.userWorkspaceRepository.findOne({
      where: { whatsappPhoneE164: phoneE164 },
    });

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

    const needle = phoneE164.replace(/\D/g, '').slice(-10);

    if (needle.length < 10) {
      return null;
    }

    const workspaceIds = await this.getWorkspaceIds();

    for (const workspaceId of workspaceIds) {
      const schema = getWorkspaceSchemaName(workspaceId);
      const contacts: Array<{
        userId: string | null;
        workspaceMemberId: string | null;
      }> = await this.dataSource
        .query(
          `SELECT cc."userId", cc."workspaceMemberId"
           FROM "${schema}"."_clientContact" cc
           JOIN "${schema}".person person ON person."id" = cc."personId"
           WHERE cc."deletedAt" IS NULL
             AND (
               person."phonesPrimaryPhoneNumber" ILIKE $1
               OR person."phonesAdditionalPhones"::text ILIKE $1
             )
           ORDER BY cc."createdAt" ASC LIMIT 1`,
          [`%${needle}%`],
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
      `SELECT id FROM core."workspace"`,
    );

    return rows.map((row) => row.id);
  }
}
