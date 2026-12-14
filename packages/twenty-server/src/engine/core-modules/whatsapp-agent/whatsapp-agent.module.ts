import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { WorkspaceDomainsModule } from 'src/engine/core-modules/domain/workspace-domains/workspace-domains.module';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';

import { AgentMessageLogService } from './agent-message-log.service';
import { DeliverWhatsappTurnJob } from './jobs/deliver-whatsapp-turn.job';
import { WhatsappAgentRouterService } from './whatsapp-agent-router.service';
import { WhatsappAgentService } from './whatsapp-agent.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { WhatsappPhoneBindingResolver } from './whatsapp-phone-binding.resolver';
import { WhatsappPhoneBindingService } from './whatsapp-phone-binding.service';

@Module({
  imports: [
    AiChatModule,
    WorkspaceDomainsModule,
    AiModelsModule,
    AiBillingModule,
    TypeOrmModule.forFeature([UserWorkspaceEntity, WorkspaceEntity]),
  ],
  providers: [
    WhatsappCloudSenderService,
    AgentMessageLogService,
    WhatsappAgentRouterService,
    WhatsappAgentService,
    WhatsappPhoneBindingService,
    WhatsappPhoneBindingResolver,
    DeliverWhatsappTurnJob,
  ],
  exports: [
    WhatsappAgentService,
    WhatsappCloudSenderService,
    WhatsappAgentRouterService,
    AgentMessageLogService,
  ],
})
export class WhatsappAgentModule {}
