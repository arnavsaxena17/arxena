import { QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// Unknown WhatsApp numbers run lead intake before any workspace exists, so
// their state and transcript cannot live in a workspace schema. These core
// tables hold the lead until the phone is bound to a userWorkspace.
@RegisteredInstanceCommand('2.25.0', 1797500000000)
export class CreateWhatsappLeadCoreTablesFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "core"."whatsappLead" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "phoneE164" character varying NOT NULL,
        "lane" character varying,
        "stage" character varying NOT NULL DEFAULT 'choose_lane',
        "details" text,
        "filename" character varying,
        "mimeType" character varying,
        "fileBase64" text,
        "workspaceId" uuid,
        "userWorkspaceId" uuid,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        "updatedAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_whatsappLead_id" PRIMARY KEY ("id")
      )`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "IDX_WHATSAPP_LEAD_PHONE_E164"
        ON "core"."whatsappLead" ("phoneE164")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_WHATSAPP_LEAD_WORKSPACE_ID"
        ON "core"."whatsappLead" ("workspaceId")`,
    );
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "core"."whatsappLeadMessage" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "leadId" uuid NOT NULL,
        "direction" character varying NOT NULL,
        "body" text NOT NULL,
        "externalMessageId" character varying,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_whatsappLeadMessage_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_whatsappLeadMessage_leadId" FOREIGN KEY ("leadId")
          REFERENCES "core"."whatsappLead"("id") ON DELETE CASCADE
      )`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_WHATSAPP_LEAD_MESSAGE_LEAD_ID_CREATED_AT"
        ON "core"."whatsappLeadMessage" ("leadId", "createdAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS "core"."whatsappLeadMessage"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "core"."whatsappLead"`);
  }
}
