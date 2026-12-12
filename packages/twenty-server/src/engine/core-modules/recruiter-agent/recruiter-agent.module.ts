import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ArxChatAgentModule } from 'src/engine/core-modules/arx-chat/arx-chat-agent.module';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { AgentTaskWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/agent-task-wake.job';
import { CandidateWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/candidate-wake.job';
import { DeliverResumedWhatsappTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/deliver-resumed-whatsapp-turn.job';
import { RecruiterAgentTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/recruiter-agent-turn.job';
import { AgentTaskListener } from 'src/engine/core-modules/recruiter-agent/listeners/agent-task.listener';
import { CandidateNewsListener } from 'src/engine/core-modules/recruiter-agent/listeners/candidate-news.listener';
import { AgentTaskWakeRecoveryService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake-recovery.service';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { CandidateNewsService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import { RecruiterAgentToolServiceImpl } from 'src/engine/core-modules/recruiter-agent/services/recruiter-agent-tool.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { RECRUITER_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-service.token';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentModule } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.module';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';

// The recruiter agent: project threads over WhatsApp, agent follow-ups as
// Tasks, and the tie-in with the candidate chat lane. @Global so
// ToolProviderModule can take the tool service by token without importing
// this module (it would close a cycle through AiChatModule).
@Global()
@Module({
  imports: [
    ArxChatAgentModule,
    WhatsappAgentModule,
    AiChatModule,
    TokenModule,
    WorkspaceModificationsModule,
    TypeOrmModule.forFeature([UserWorkspaceEntity, WorkspaceEntity]),
  ],
  providers: [
    RecruiterApiTokenService,
    AgentTaskWakeService,
    AgentTaskWakeRecoveryService,
    CandidateLaneService,
    CandidateNewsService,
    HiringPlanService,
    RecruiterAgentToolServiceImpl,
    {
      provide: RECRUITER_AGENT_TOOL_SERVICE_TOKEN,
      useExisting: RecruiterAgentToolServiceImpl,
    },
    AgentTaskListener,
    CandidateNewsListener,
    AgentTaskWakeJob,
    CandidateWakeJob,
    RecruiterAgentTurnJob,
    DeliverResumedWhatsappTurnJob,
  ],
  exports: [RECRUITER_AGENT_TOOL_SERVICE_TOKEN, CandidateLaneService],
})
export class RecruiterAgentModule {}
