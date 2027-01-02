import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ArxChatAgentModule } from 'src/engine/core-modules/arx-chat/arx-chat-agent.module';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { SerpModule } from 'src/engine/core-modules/bright-data/serp.module';
import { CandidateShortlistService } from 'src/engine/core-modules/candidate-shortlist/services/candidate-shortlist.service';
import { CandidateSourcingModule } from 'src/engine/core-modules/candidate-sourcing/candidate-sourcing.module';
import { FileEmailAttachmentModule } from 'src/engine/core-modules/file/file-email-attachment/file-email-attachment.module';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { GraphQLExecutionModule } from 'src/engine/core-modules/graphql/graphql-execution.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { RecordCrudModule } from 'src/engine/core-modules/record-crud/record-crud.module';
import { ProjectTransferController } from 'src/engine/core-modules/recruiter-agent/controllers/project-transfer.controller';
import { ScreeningPlanController } from 'src/engine/core-modules/recruiter-agent/controllers/screening-plan.controller';
import { AgentTaskWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/agent-task-wake.job';
import { CandidateWakeJob } from 'src/engine/core-modules/recruiter-agent/jobs/candidate-wake.job';
import { CandidateNewsTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/candidate-news-turn.job';
import { ProjectReviewJob } from 'src/engine/core-modules/recruiter-agent/jobs/project-review.job';
import { ScoreCandidateCvJob } from 'src/engine/core-modules/recruiter-agent/jobs/score-candidate-cv.job';
import { DeliverResumedWhatsappTurnJob } from 'src/engine/core-modules/recruiter-agent/jobs/deliver-resumed-whatsapp-turn.job';
import { AgentTaskListener } from 'src/engine/core-modules/recruiter-agent/listeners/agent-task.listener';
import { CandidateNewsListener } from 'src/engine/core-modules/recruiter-agent/listeners/candidate-news.listener';
import { AgentTaskWakeRecoveryService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake-recovery.service';
import { AgentTaskWakeService } from 'src/engine/core-modules/recruiter-agent/services/agent-task-wake.service';
import { CandidateChatReaderService } from 'src/engine/core-modules/recruiter-agent/services/candidate-chat-reader.service';
import { CandidateJobStatusService } from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { CandidateNewsDebounceService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news-debounce.service';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { CandidateScreeningService } from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';
import { CandidateStatusSweepService } from 'src/engine/core-modules/recruiter-agent/services/candidate-status-sweep.service';
import { CandidateWakeRecoveryService } from 'src/engine/core-modules/recruiter-agent/services/candidate-wake-recovery.service';
import { DocumentSharingService } from 'src/engine/core-modules/recruiter-agent/services/document-sharing.service';
import { HiringPlanService } from 'src/engine/core-modules/recruiter-agent/services/hiring-plan.service';
import { ProjectFitmentRubricService } from 'src/engine/core-modules/recruiter-agent/services/project-fitment-rubric.service';
import { ProjectReviewService } from 'src/engine/core-modules/recruiter-agent/services/project-review.service';
import { RecruiterAgentToolServiceImpl } from 'src/engine/core-modules/recruiter-agent/services/recruiter-agent-tool.service';
import { RecruiterJobStatusService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-job-status.service';
import { ProjectTransferService } from 'src/engine/core-modules/recruiter-agent/services/project-transfer.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { ReminderService } from 'src/engine/core-modules/recruiter-agent/services/reminder.service';
import { ScreeningPlanService } from 'src/engine/core-modules/recruiter-agent/services/screening-plan.service';
import { WhatsappLeadHandoffService } from 'src/engine/core-modules/recruiter-agent/services/whatsapp-lead-handoff.service';
import { RECRUITER_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-service.token';
import { AgreementEmailService } from 'src/engine/core-modules/service-agreement/services/agreement-email.service';
import { AgreementPdfService } from 'src/engine/core-modules/service-agreement/services/agreement-pdf.service';
import { CompanyDetailsLookupService } from 'src/engine/core-modules/service-agreement/services/company-details-lookup.service';
import { ServiceAgreementService } from 'src/engine/core-modules/service-agreement/services/service-agreement.service';
import { SignedAgreementCheckService } from 'src/engine/core-modules/service-agreement/services/signed-agreement-check.service';
import { ToolModule } from 'src/engine/core-modules/tool/tool.module';
import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { WhatsappAgentModule } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.module';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';
import { AiChatModule } from 'src/engine/metadata-modules/ai/ai-chat/ai-chat.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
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
    AiBillingModule,
    AiModelsModule,
    SerpModule,
    TokenModule,
    MeteredLlmModule,
    // CandidateFitmentService writes fitment keys through OutreachTabService
    // and reads the CV via CandidateDataService; the judge scores the rubric.
    OutreachCommandModule,
    CandidateSourcingModule,
    JudgeModule,
    WorkspaceModificationsModule,
    WorkspaceCacheStorageModule,
    FileModule,
    FileEmailAttachmentModule,
    ToolModule,
    GraphQLExecutionModule,
    RecordCrudModule,
    PersonLinkModule,
    TypeOrmModule.forFeature([UserWorkspaceEntity, WorkspaceEntity]),
  ],
  controllers: [ScreeningPlanController, ProjectTransferController],
  providers: [
    RecruiterApiTokenService,
    WhatsappLeadHandoffService,
    AgentTaskWakeService,
    AgentTaskWakeRecoveryService,
    ReminderService,
    CandidateJobStatusService,
    RecruiterJobStatusService,
    CandidateLaneService,
    LaneNewsService,
    CandidateNewsDebounceService,
    CandidateScreeningService,
    CandidateFitmentService,
    CandidateWakeRecoveryService,
    CandidateStatusSweepService,
    HiringPlanService,
    ProjectReviewService,
    ProjectTransferService,
    ProjectFitmentRubricService,
    ScreeningPlanService,
    DocumentSharingService,
    // The service agreement needs both this module's client news and
    // WhatsappAgentModule, whose intake agent uses it in turn
    AgreementEmailService,
    AgreementPdfService,
    CompanyDetailsLookupService,
    ServiceAgreementService,
    SignedAgreementCheckService,
    CandidateShortlistService,
    CandidateChatReaderService,
    RecruiterAgentToolServiceImpl,
    {
      provide: RECRUITER_AGENT_TOOL_SERVICE_TOKEN,
      useExisting: RecruiterAgentToolServiceImpl,
    },
    AgentTaskListener,
    CandidateNewsListener,
    AgentTaskWakeJob,
    CandidateWakeJob,
    CandidateNewsTurnJob,
    DeliverResumedWhatsappTurnJob,
    ProjectReviewJob,
    ScoreCandidateCvJob,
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
    LaneNewsService,
    ReminderService,
    WhatsappLeadHandoffService,
    CompanyDetailsLookupService,
    ServiceAgreementService,
  ],
})
export class RecruiterAgentModule {}
