import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';

import { DataSource } from 'typeorm';

import {
  type RecoverWhatsappSendResult,
  WhatsappReengagementService,
} from 'src/engine/core-modules/arx-chat/services/whatsapp-api/facebook-whatsapp/whatsapp-reengagement.service';
import {
  registerClosedWindowSender,
  type SendTemplateIfWindowClosed,
} from 'src/engine/core-modules/arx-chat/utils/whatsapp-closed-window-registry.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// Meta takes a free-form message outside the 24h window and only rejects it
// later. Checking first sends the template straight away instead.
@Injectable()
export class WhatsappClosedWindowService implements OnModuleInit {
  private readonly logger = new Logger(WhatsappClosedWindowService.name);

  constructor(
    private readonly whatsappReengagementService: WhatsappReengagementService,
    @InjectDataSource()
    private readonly dataSource: DataSource,
  ) {}

  onModuleInit(): void {
    registerClosedWindowSender((input) => this.sendTemplateIfClosed(input));
  }

  async sendTemplateIfClosed({
    workspaceId,
    candidateId,
    text,
    apiToken,
  }: Parameters<SendTemplateIfWindowClosed>[0]): Promise<RecoverWhatsappSendResult | null> {
    if (await this.isWindowOpen(workspaceId, candidateId)) {
      return null;
    }

    return this.whatsappReengagementService.recover({
      workspaceId,
      candidateId,
      failedMessageId: randomUUID(),
      failedMessageText: text,
      failure: { reason: 'reengagement_window_closed', code: null, detail: '' },
      apiToken,
    });
  }

  // The window belongs to the phone number, so a reply on another project
  // counts too. Only Meta's own ids (wamid) count: a reply to a Unipile number
  // does not open the window, and the stored channel does not tell them apart.
  private async isWindowOpen(
    workspaceId: string,
    candidateId: string,
  ): Promise<boolean> {
    const schema = getWorkspaceSchemaName(workspaceId);

    try {
      const rows: unknown[] = await this.dataSource.query(
        `SELECT 1
         FROM "${schema}"."_candidate" target
         JOIN "${schema}".person target_person ON target_person.id = target."peopleId"
         JOIN "${schema}".person person
           ON person.id = target_person.id
           OR person."phonesPrimaryPhoneNumber" = NULLIF(target_person."phonesPrimaryPhoneNumber", '')
         JOIN "${schema}"."_candidate" candidate ON candidate."peopleId" = person.id
         JOIN "${schema}"."_chatMessage" message ON message."candidateId" = candidate.id
         CROSS JOIN LATERAL jsonb_array_elements(
           CASE WHEN jsonb_typeof(message."messageObj") = 'array'
             THEN message."messageObj" ELSE '[]'::jsonb END
         ) turn
         WHERE target.id = $1
           AND message."updatedAt" > now() - interval '24 hours'
           AND message.name NOT IN ('agentInstruction', 'botMessage')
           AND turn->>'role' = 'user'
           AND COALESCE(turn->>'id', message."externalMessageId") LIKE 'wamid.%'
           AND COALESCE((turn->>'timestamp')::timestamptz, message."createdAt") > now() - interval '24 hours'
         LIMIT 1`,
        [candidateId],
      );

      return rows.length > 0;
    } catch (error) {
      // Send as written: if the window is closed, Meta's rejection still
      // triggers the template from the status webhook
      this.logger.warn(
        `Could not check the WhatsApp window for candidate ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
      );

      return true;
    }
  }
}
