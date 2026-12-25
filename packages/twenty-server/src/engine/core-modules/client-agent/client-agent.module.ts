import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { EventLogEmitterModule } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.module';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { GraphQLExecutionModule } from 'src/engine/core-modules/graphql/graphql-execution.module';
import { CLIENT_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/client-agent-tool-service.token';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentModule } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';

import { ClientAgentRouterService } from './client-agent-router.service';
import { ClientAgentService } from './client-agent.service';
import { ClientAgentToolServiceImpl } from './services/client-agent-tool.service';
import { ClientJobStatusService } from './services/client-job-status.service';
import { ClientLaneGuardService } from './services/client-lane-guard.service';
import { ClientRequestTaskService } from './services/client-request-task.service';
import { ClientOutboundService } from './services/client-outbound.service';
import { ClientPromptService } from './services/client-prompt.service';

@Global()
@Module({
  imports: [
    AiChatModule,
    AiModelsModule,
    AiBillingModule,
    EventLogEmitterModule,
    FileModule,
    GraphQLExecutionModule,
    TokenModule,
    WhatsappAgentModule,
    TypeOrmModule.forFeature([UserWorkspaceEntity, WorkspaceEntity]),
  ],
  providers: [
    ClientJobStatusService,
    ClientRequestTaskService,
    ClientAgentRouterService,
    ClientAgentService,
    ClientAgentToolServiceImpl,
    ClientLaneGuardService,
    ClientOutboundService,
    ClientPromptService,
    {
      provide: CLIENT_AGENT_TOOL_SERVICE_TOKEN,
      useExisting: ClientAgentToolServiceImpl,
    },
  ],
  exports: [
    ClientAgentService,
    ClientAgentRouterService,
    ClientLaneGuardService,
    ClientOutboundService,
    ClientPromptService,
    CLIENT_AGENT_TOOL_SERVICE_TOKEN,
  ],
})
export class ClientAgentModule {}
