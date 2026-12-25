import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ArxChatAgentModule } from 'src/engine/core-modules/arx-chat/arx-chat-agent.module';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { CandidateSourcingModule } from 'src/engine/core-modules/candidate-sourcing/candidate-sourcing.module';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { GraphQLExecutionModule } from 'src/engine/core-modules/graphql/graphql-execution.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { AgentTaskWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/agent-task-wake.job';
import { CandidateWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/candidate-wake.job';
import { CandidateNewsTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/candidate-news-turn.job';
import { DeliverResumedWhatsappTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/deliver-resumed-whatsapp-turn.job';
import { AgentTaskListener } from 'src/engine/core-modules/recruiter-agent/listeners/agent-task.listener';
import { CandidateNewsListener } from 'src/engine/core-modules/recruiter-agent/listeners/candidate-news.listener';
import { CandidateCvFitmentListener } from 'src/engine/core-modules/recruiter-agent/listeners/candidate-cv-fitment.listener';
import { AgentTaskWakeRecoveryService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake-recovery.service';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import { CandidateJobStatusService } from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { CandidateNewsDebounceService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news-debounce.service';
import { CandidateNewsService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news.service';
import { ClientNewsService } from 'src/engine/core-modules/recruiter-agent/services/client-news.service';
import { CandidateScreeningService } from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';
import { CandidateWakeRecoveryService } from 'src/engine/core-modules/recruiter-agent/services/candidate-wake-recovery.service';
import { DocumentSharingService } from 'src/engine/core-modules/recruiter-agent/services/document-sharing.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import { RecruiterAgentToolServiceImpl } from 'src/engine/core-modules/recruiter-agent/services/recruiter-agent-tool.service';
import { RecruiterJobStatusService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-job-status.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { WhatsappLeadHandoffService } from 'src/engine/core-modules/recruiter-agent/services/whatsapp-lead-handoff.service';
import { RECRUITER_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-service.token';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentModule } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.module';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';
import { PersonLinkModule } from 'src/modules/person-link/person-link.module';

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
    MeteredLlmModule,
    // CandidateFitmentService writes fitment keys through OutreachTabService
    // and reads the CV via CandidateDataService; the judge scores the rubric.
    OutreachCommandModule,
    CandidateSourcingModule,
    JudgeModule,
    WorkspaceModificationsModule,
    FileModule,
    GraphQLExecutionModule,
    PersonLinkModule,
    TypeOrmModule.forFeature([UserWorkspaceEntity, WorkspaceEntity]),
  ],
  providers: [
    RecruiterApiTokenService,
    WhatsappLeadHandoffService,
    AgentTaskWakeService,
    AgentTaskWakeRecoveryService,
    CandidateJobStatusService,
    RecruiterJobStatusService,
    CandidateLaneService,
    CandidateNewsService,
    CandidateNewsDebounceService,
    ClientNewsService,
    CandidateScreeningService,
    CandidateFitmentService,
    CandidateWakeRecoveryService,
    HiringPlanService,
    ProjectFitmentRubricService,
    ScreeningPlanService,
    DocumentSharingService,
    RecruiterAgentToolServiceImpl,
    {
      provide: RECRUITER_AGENT_TOOL_SERVICE_TOKEN,
      useExisting: RecruiterAgentToolServiceImpl,
    },
    AgentTaskListener,
    CandidateNewsListener,
    CandidateCvFitmentListener,
    AgentTaskWakeJob,
    CandidateWakeJob,
    CandidateNewsTurnJob,
    DeliverResumedWhatsappTurnJob,
  ],
  exports: [
    RECRUITER_AGENT_TOOL_SERVICE_TOKEN,
    RecruiterApiTokenService,
    CandidateLaneService,
    CandidateScreeningService,
    CandidateFitmentService,
    ProjectFitmentRubricService,
    ScreeningPlanService,
    CandidateNewsDebounceService,
    ClientNewsService,
    WhatsappLeadHandoffService,
  ],
})
export class RecruiterAgentModule {}
