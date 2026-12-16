import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// A person can be a recruiter in workspace A and a client in workspace B with
// the same phone. The global unique index on whatsappPhoneE164 rejected the
// second binding, so the conflict check is now scoped per workspace and the
// index is composite.
@RegisteredInstanceCommand('2.25.0', 1794100000000)
export class ScopeWhatsappPhoneBindingPerWorkspaceFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_user_workspace_whatsapp_phone_e164"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_USER_WORKSPACE_WHATSAPP_PHONE_UNIQUE"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_workspace_workspace_whatsapp_phone_e164"
      ON "core"."userWorkspace" ("workspaceId", "whatsappPhoneE164")
      WHERE "whatsappPhoneE164" IS NOT NULL AND "deletedAt" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_user_workspace_workspace_whatsapp_phone_e164"`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "IDX_user_workspace_whatsapp_phone_e164"
      ON "core"."userWorkspace" ("whatsappPhoneE164")
      WHERE "whatsappPhoneE164" IS NOT NULL
    `);
  }
}
