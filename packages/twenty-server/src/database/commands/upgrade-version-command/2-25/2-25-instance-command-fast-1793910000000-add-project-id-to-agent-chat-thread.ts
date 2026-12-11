import { type QueryRunner } from 'typeorm';

import { RegisteredInstanceCommand } from 'src/engine/core-modules/upgrade/decorators/registered-instance-command.decorator';
import { type FastInstanceCommand } from 'src/engine/core-modules/upgrade/interfaces/fast-instance-command.interface';

// A WhatsApp recruiter works on several jobs at once, so each project gets its
// own thread. lastBrowsingContext can't hold this: it is replaced by every
// message's context and cleared by a message with none.
@RegisteredInstanceCommand('2.25.0', 1793910000000)
export class AddProjectIdToAgentChatThreadFastInstanceCommand implements FastInstanceCommand {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "core"."agentChatThread" ADD COLUMN IF NOT EXISTS "projectId" uuid`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_AGENT_CHAT_THREAD_USER_WORKSPACE_ID_PROJECT_ID" ON "core"."agentChatThread" ("userWorkspaceId", "projectId")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "core"."IDX_AGENT_CHAT_THREAD_USER_WORKSPACE_ID_PROJECT_ID"`,
    );
    await queryRunner.query(
      `ALTER TABLE "core"."agentChatThread" DROP COLUMN IF EXISTS "projectId"`,
    );
  }
}
