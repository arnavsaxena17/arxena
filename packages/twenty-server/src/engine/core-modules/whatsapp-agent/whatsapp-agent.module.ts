import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { CacheLockModule } from 'src/engine/core-modules/cache-lock/cache-lock.module';
import { WorkspaceDomainsModule } from 'src/engine/core-modules/domain/workspace-domains/workspace-domains.module';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { ReplyCheckModule } from 'src/engine/core-modules/reply-check/reply-check.module';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';
import { UserRoleModule } from 'src/engine/metadata-modules/user-role/user-role.module';
import { PersonLinkModule } from 'src/modules/person-link/person-link.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';

import { AgentMessageLogService } from './agent-message-log.service';
import { WhatsappLeadEntity } from './entities/whatsapp-lead.entity';
import { WhatsappLeadMessageEntity } from './entities/whatsapp-lead-message.entity';
import { WhatsappAgentController } from './whatsapp-agent.controller';
import { DeliverWhatsappTurnJob } from './jobs/deliver-whatsapp-turn.job';
import { ResumeWhatsappAgentAutomationJob } from './jobs/resume-whatsapp-agent-automation.job';
import { WhatsappAgentMediaService } from './whatsapp-agent-media.service';
import { WhatsappAgentAutomationListener } from './whatsapp-agent-automation.listener';
import { WhatsappAgentRouterService } from './whatsapp-agent-router.service';
import { WhatsappAgentService } from './whatsapp-agent.service';
import { WhatsappCloudSenderService } from './whatsapp-cloud-sender.service';
import { WhatsappPhoneBindingResolver } from './whatsapp-phone-binding.resolver';
import { WhatsappPhoneBindingService } from './whatsapp-phone-binding.service';
import { WhatsappLeadAgentService } from './whatsapp-lead-agent.service';
import { WhatsappLeadIntakeService } from './whatsapp-lead-intake.service';
import { WhatsappLaneIdentityService } from './whatsapp-lane-identity.service';

@Module({
  imports: [
    AiChatModule,
    CacheLockModule,
    WorkspaceDomainsModule,
    AiModelsModule,
    AiBillingModule,
    FileModule,
    MeteredLlmModule,
    TokenModule,
    WorkspaceCacheStorageModule,
    PersonLinkModule,
    ReplyCheckModule,
    UserRoleModule,
    TypeOrmModule.forFeature([
      UserWorkspaceEntity,
      WorkspaceEntity,
      WhatsappLeadEntity,
      WhatsappLeadMessageEntity,
    ]),
  ],
  providers: [
    JwtAuthGuard,
    WhatsappCloudSenderService,
    WhatsappAgentMediaService,
    AgentMessageLogService,
    WhatsappAgentRouterService,
    WhatsappAgentService,
    WhatsappPhoneBindingService,
    WhatsappLeadAgentService,
    WhatsappLeadIntakeService,
    WhatsappLaneIdentityService,
    WhatsappPhoneBindingResolver,
    DeliverWhatsappTurnJob,
    WhatsappAgentAutomationListener,
    ResumeWhatsappAgentAutomationJob,
  ],
  controllers: [WhatsappAgentController],
  exports: [
    WhatsappAgentService,
    WhatsappCloudSenderService,
    WhatsappAgentRouterService,
    AgentMessageLogService,
    WhatsappAgentMediaService,
    WhatsappLeadIntakeService,
    WhatsappLaneIdentityService,
  ],
})
export class WhatsappAgentModule {}
