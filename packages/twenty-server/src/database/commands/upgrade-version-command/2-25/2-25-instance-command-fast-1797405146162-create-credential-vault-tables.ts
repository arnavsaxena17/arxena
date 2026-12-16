import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

@RegisteredInstanceCommand('2.25.0', 1797405146162)
export class CreateCredentialVaultTablesFastInstanceCommand
  implements FastInstanceCommand
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "core"."credentialVaultEntry" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "workspaceId" uuid NOT NULL,
        "workspaceMemberId" uuid,
        "service" character varying(64) NOT NULL,
        "label" character varying(255) NOT NULL,
        "accountIdentifier" character varying(255),
        "kind" character varying(32) NOT NULL,
        "encryptedPayload" text NOT NULL,
        "status" character varying(32) NOT NULL DEFAULT 'ACTIVE',
        "lastUsedAt" TIMESTAMP WITH TIME ZONE,
        "lastValidatedAt" TIMESTAMP WITH TIME ZONE,
        "expiresAt" TIMESTAMP WITH TIME ZONE,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "deletedAt" TIMESTAMP WITH TIME ZONE,
        CONSTRAINT "PK_credentialVaultEntry" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_credentialVaultEntry_encryptedPayload_encrypted"
          CHECK ("encryptedPayload" LIKE 'enc:v2:%')
      )
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE"
       ON "core"."credentialVaultEntry" ("workspaceId", "workspaceMemberId", "service")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE_LABEL_UNIQUE"
       ON "core"."credentialVaultEntry" ("workspaceId", "workspaceMemberId", "service", "label")
       WHERE "deletedAt" IS NULL`,
    );
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "core"."credentialVaultEntry"
          ADD CONSTRAINT "FK_credentialVaultEntry_workspaceId"
          FOREIGN KEY ("workspaceId") REFERENCES "core"."workspace"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION;
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "core"."credentialVaultRequest" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "workspaceId" uuid NOT NULL,
        "workspaceMemberId" uuid,
        "tokenHash" character varying(64) NOT NULL,
        "service" character varying(64) NOT NULL,
        "label" character varying(255) NOT NULL,
        "fields" jsonb NOT NULL,
        "reason" text,
        "status" character varying(32) NOT NULL DEFAULT 'PENDING',
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "submittedAt" TIMESTAMP WITH TIME ZONE,
        "threadId" uuid,
        "turnId" uuid,
        "credentialId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_credentialVaultRequest" PRIMARY KEY ("id")
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_CREDENTIAL_VAULT_REQUEST_TOKEN_HASH_UNIQUE"
       ON "core"."credentialVaultRequest" ("tokenHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_CREDENTIAL_VAULT_REQUEST_WORKSPACE_MEMBER_STATUS"
       ON "core"."credentialVaultRequest" ("workspaceId", "workspaceMemberId", "status")`,
    );
    await queryRunner.query(`
      DO $$ BEGIN
        ALTER TABLE "core"."credentialVaultRequest"
          ADD CONSTRAINT "FK_credentialVaultRequest_workspaceId"
          FOREIGN KEY ("workspaceId") REFERENCES "core"."workspace"("id")
          ON DELETE CASCADE ON UPDATE NO ACTION;
      EXCEPTION WHEN duplicate_object THEN null; END $$
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "core"."credentialVaultRequest"
       DROP CONSTRAINT IF EXISTS "FK_credentialVaultRequest_workspaceId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_CREDENTIAL_VAULT_REQUEST_WORKSPACE_MEMBER_STATUS"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_CREDENTIAL_VAULT_REQUEST_TOKEN_HASH_UNIQUE"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "core"."credentialVaultRequest"`,
    );
    await queryRunner.query(
      `ALTER TABLE "core"."credentialVaultEntry"
       DROP CONSTRAINT IF EXISTS "FK_credentialVaultEntry_workspaceId"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE_LABEL_UNIQUE"`,
    );
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_CREDENTIAL_VAULT_ENTRY_WORKSPACE_MEMBER_SERVICE"`,
    );
    await queryRunner.query(
      `DROP TABLE IF EXISTS "core"."credentialVaultEntry"`,
    );
  }
}
