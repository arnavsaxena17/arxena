import { QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// Registry of the keys a workspace stores in otherFields, so a fact asked for
// under a new spelling reuses its column instead of adding a duplicate one
@RegisteredInstanceCommand('2.25.0', 1797600000000)
export class CreateOtherFieldKeyCoreTableFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "core"."otherFieldKey" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "workspaceId" uuid NOT NULL,
        "scope" character varying NOT NULL,
        "key" character varying NOT NULL,
        "label" character varying,
        "description" text,
        "type" character varying,
        "aliases" jsonb NOT NULL DEFAULT '[]',
        "source" character varying NOT NULL,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_otherFieldKey_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_otherFieldKey_workspaceId" FOREIGN KEY ("workspaceId")
          REFERENCES "core"."workspace"("id") ON DELETE CASCADE
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_OTHER_FIELD_KEY_WORKSPACE_SCOPE_KEY_UNIQUE"
        ON "core"."otherFieldKey" ("workspaceId", "scope", "key")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "core"."otherFieldKey"`);
  }
}
