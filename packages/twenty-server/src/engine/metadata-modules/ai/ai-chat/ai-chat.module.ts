import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { UnipilePoolModule } from 'src/engine/core-modules/arx-chat/unipile-pool.module';
import { WorkspaceDomainsModule } from 'src/engine/core-modules/domain/workspace-domains/workspace-domains.module';
import { FileEntity } from 'src/engine/core-modules/file/entities/file.entity';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { ThrottlerModule } from 'src/engine/core-modules/throttler/throttler.module';
import { ToolProviderModule } from 'src/engine/core-modules/tool-provider/tool-provider.module';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { UserWorkspaceModule } from 'src/engine/core-modules/user-workspace/user-workspace.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { AiAgentExecutionModule } from 'src/engine/metadata-modules/ai/ai-agent-execution/ai-agent-execution.module';
import { AgentMessagePartEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message-part.entity';
import { AgentMessageEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-message.entity';
import { AgentTurnEntity } from 'src/engine/metadata-modules/ai/ai-agent-execution/entities/agent-turn.entity';
import { MetricsModule } from 'src/engine/core-modules/metrics/metrics.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiGraphqlApiExceptionInterceptor } from 'src/engine/metadata-modules/ai/interceptors/ai-graphql-api-exception.interceptor';
import { PermissionsModule } from 'src/engine/metadata-modules/permissions/permissions.module';
import { SkillModule } from 'src/engine/metadata-modules/skill/skill.module';
import { TwentyORMModule } from 'src/engine/twenty-orm/twenty-orm.module';
import { provideWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/provide-workspace-scoped-repository';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { DashboardToolsModule } from 'src/modules/dashboard/tools/dashboard-tools.module';
import { WorkflowToolsModule } from 'src/modules/workflow/workflow-tools/workflow-tools.module';

import { AgentChatThreadEntity } from './entities/agent-chat-thread.entity';
import { StreamAgentChatJob } from './jobs/stream-agent-chat.job';
import { ResumeWaitingAgentRunJob } from './jobs/resume-waiting-agent-run.job';
import { AgentChatResolver } from './resolvers/agent-chat.resolver';
import { AgentChatSubscriptionResolver } from './resolvers/agent-chat-subscription.resolver';
import { AgentChatCancelSubscriberService } from './services/agent-chat-cancel-subscriber.service';
import { AgentChatEventPublisherService } from './services/agent-chat-event-publisher.service';
import { AgentChatStreamHeartbeatService } from './services/agent-chat-stream-heartbeat.service';
import { AgentChatQueueRecoveryService } from 'src/engine/metadata-modules/ai/ai-chat/services/agent-chat-queue-recovery.service';
import { AgentChatStreamingService } from './services/agent-chat-streaming.service';
import { AgentChatService } from './services/agent-chat.service';
import { AgentTitleGenerationService } from './services/agent-title-generation.service';
import { ChatExecutionService } from './services/chat-execution.service';
import { MessagePruningService } from './services/message-pruning.service';
import { KeyValuePairModule } from 'src/engine/core-modules/key-value-pair/key-value-pair.module';
import { ServiceAgreementStatusService } from 'src/engine/core-modules/service-agreement/services/service-agreement-status.service';
import { ClientAccessService } from 'src/engine/core-modules/client-agent/services/client-access.service';
import { ProjectFactsService } from './services/project-facts.service';
import { ProjectThreadContextService } from './services/project-thread-context.service';
import { RecruiterSteeringService } from './services/recruiter-steering.service';
import { SystemPromptBuilderService } from './services/system-prompt-builder.service';

import { SubagentRunStoreService } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/subagent-run-store.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentChatThreadEntity,
      FileEntity,
      UserWorkspaceEntity,
      WorkspaceEntity,
    ]),
    AiAgentExecutionModule,
    KeyValuePairModule,
    BillingModule,
    ThrottlerModule,
    FileModule,
    PermissionsModule,
    SkillModule,
    WorkspaceCacheStorageModule,
    WorkspaceCacheModule,
    WorkspaceDomainsModule,
    TwentyORMModule,
    TokenModule,
    UserWorkspaceModule,
    AiBillingModule,
    MetricsModule,
    ToolProviderModule,
    DashboardToolsModule,
    WorkflowToolsModule,
    UnipilePoolModule,
    WorkspaceModificationsModule,
    OutreachCommandModule,
  ],
  providers: [
    AgentChatCancelSubscriberService,
    AgentChatEventPublisherService,
    AgentChatStreamHeartbeatService,
    AgentChatResolver,
    AgentChatSubscriptionResolver,
    AgentChatService,
    AgentChatQueueRecoveryService,
    AgentChatStreamingService,
    AgentTitleGenerationService,
    ChatExecutionService,
    MessagePruningService,
    ProjectFactsService,
    ProjectThreadContextService,
    RecruiterSteeringService,
    // Here and not in ClientAgentModule, which imports this module
    ClientAccessService,
    // Here for the same reason: the project brief shows the agreement status
    ServiceAgreementStatusService,
    ResumeWaitingAgentRunJob,
    StreamAgentChatJob,
    SubagentRunStoreService,
    SystemPromptBuilderService,
    AiGraphqlApiExceptionInterceptor,
    provideWorkspaceScopedRepository(AgentChatThreadEntity),
    provideWorkspaceScopedRepository(AgentTurnEntity),
    provideWorkspaceScopedRepository(AgentMessageEntity),
    provideWorkspaceScopedRepository(AgentMessagePartEntity),
    provideWorkspaceScopedRepository(FileEntity),
  ],
  exports: [
    ClientAccessService,
    ServiceAgreementStatusService,
    AgentChatService,
    AgentChatStreamingService,
    SystemPromptBuilderService,
    TypeOrmModule.forFeature([AgentChatThreadEntity]),
  ],
})
export class AiChatModule {}
