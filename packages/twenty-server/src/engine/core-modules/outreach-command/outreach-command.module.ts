import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ApifyModule } from 'src/engine/core-modules/apify/apify.module';
import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { AccountRateLimitModule } from 'src/engine/core-modules/account-rate-limit/account-rate-limit.module';
import { UnipileCompanyService } from 'src/engine/core-modules/arx-chat/services/unipile-company.service';
import { UnipilePoolModule } from 'src/engine/core-modules/arx-chat/unipile-pool.module';
import { LinkedinProfileRuntimeModule } from 'src/engine/core-modules/linkedin-profile-runtime/linkedin-profile-runtime.module';
import { ApiKeyModule } from 'src/engine/core-modules/api-key/api-key.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { CandidateSearchModule } from 'src/engine/core-modules/candidate-search/candidate-search.module';
import { CandidateSourcingModule } from 'src/engine/core-modules/candidate-sourcing/candidate-sourcing.module';
import { EnvironmentModule } from 'src/engine/core-modules/environment/environment.module';
import { FeatureFlagModule } from 'src/engine/core-modules/feature-flag/feature-flag.module';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { OutreachCommandController } from 'src/engine/core-modules/outreach-command/controllers/outreach-command.controller';
import { OutreachDecisionModule } from 'src/engine/core-modules/outreach-command/outreach-decision.module';
import { OutreachMockController } from 'src/engine/core-modules/outreach-command/controllers/outreach-mock.controller';
import { OutreachInboundReplyWindowService } from 'src/engine/core-modules/outreach-command/jobs/outreach-inbound-reply-window.job';
import { OutreachInboundEmailListener } from 'src/engine/core-modules/outreach-command/listeners/outreach-inbound-email.listener';
import { OutreachWorkspaceProfileBootstrapJob } from 'src/engine/core-modules/outreach-command/jobs/outreach-workspace-profile-bootstrap.job';
import { EnsureOutreachProjectService } from 'src/engine/core-modules/outreach-command/services/ensure-outreach-project.service';
import { FetchAndUpsertLocalBusinessesService } from 'src/engine/core-modules/outreach-command/services/fetch-and-upsert-local-businesses.service';
import { ClassifyAndUpsertLocalPlacesService } from 'src/engine/core-modules/outreach-command/services/classify-and-upsert-local-places.service';
import { FetchCompanyDetailsService } from 'src/engine/core-modules/outreach-command/services/fetch-company-details.service';
import { FetchLinkedinMessagesService } from 'src/engine/core-modules/outreach-command/services/fetch-linkedin-messages.service';
import { VisitLinkedinProfileService } from 'src/engine/core-modules/outreach-command/services/visit-linkedin-profile.service';
import { FetchUserCommentsService } from 'src/engine/core-modules/outreach-command/services/fetch-user-comments.service';
import { OutreachLogicFunctionNativeExecutor } from 'src/engine/core-modules/outreach-command/services/outreach-logic-function-native.executor';
import { OutreachUnipilePacingService } from 'src/engine/core-modules/outreach-command/services/outreach-unipile-pacing.service';
import { PlanLocalBusinessCityCoverageService } from 'src/engine/core-modules/outreach-command/services/plan-local-business-city-coverage.service';
import { SearchPeopleForCompanyService } from 'src/engine/core-modules/outreach-command/services/search-people-for-company.service';
import { SearchPeopleService } from 'src/engine/core-modules/outreach-command/services/search-people.service';
import { SearchCompaniesService } from 'src/engine/core-modules/outreach-command/services/search-companies.service';
import { SearchCrunchbaseCompaniesService } from 'src/engine/core-modules/outreach-command/services/search-crunchbase-companies.service';
import { SearchJobsService } from 'src/engine/core-modules/outreach-command/services/search-jobs.service';
import { SearchPostsService } from 'src/engine/core-modules/outreach-command/services/search-posts.service';
import { SaveOutreachPeopleToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-people-to-crm.service';
import { UploadProfilesToCrmService } from 'src/engine/core-modules/outreach-command/services/upload-profiles-to-crm.service';
import { SaveOutreachCompaniesToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-companies-to-crm.service';
import { OutreachTabDedupeService } from 'src/engine/core-modules/outreach-command/services/outreach-tab-dedupe.service';
import { OutreachTabExportService } from 'src/engine/core-modules/outreach-command/services/outreach-tab-export.service';
import { UpsertCompaniesService } from 'src/engine/core-modules/outreach-command/services/upsert-companies.service';
import { EnrichContactService } from 'src/engine/core-modules/outreach-command/services/enrich-contact.service';
import { CreateReferralCandidateService } from 'src/engine/core-modules/outreach-command/services/create-referral-candidate.service';
import { OutreachCopyCandidatesService } from 'src/engine/core-modules/outreach-command/services/outreach-copy-candidates.service';
import { OutreachDraftTemplateService } from 'src/engine/core-modules/outreach-command/services/outreach-draft-template.service';
import { NotifyMemberSystemEmailService } from 'src/engine/core-modules/outreach-command/services/notify-member-system-email.service';
import { GetProjectAttachmentsService } from 'src/engine/core-modules/outreach-command/services/get-project-attachments.service';
import { GetCalendarAvailabilityService } from 'src/engine/core-modules/outreach-command/services/get-calendar-availability.service';
import { OutreachFakeProfileDetectorService } from 'src/engine/core-modules/outreach-command/services/outreach-fake-profile-detector.service';
import { OutreachFilterProfilesService } from 'src/engine/core-modules/outreach-command/services/outreach-filter-profiles.service';
import { OutreachMessagePersistService } from 'src/engine/core-modules/outreach-command/services/outreach-message-persist.service';
import { OutreachMemberAssignmentService } from 'src/engine/core-modules/outreach-command/services/outreach-member-assignment.service';
import { OutreachSendWaveAdmissionService } from 'src/engine/core-modules/outreach-command/services/outreach-send-wave-admission.service';
import { OutreachCompanyDedupeService } from 'src/engine/core-modules/outreach-command/services/outreach-company-dedupe.service';
import { OutreachWarmOverlapService } from 'src/engine/core-modules/outreach-command/services/outreach-warm-overlap.service';
import { OutreachSenderProfileService } from 'src/engine/core-modules/outreach-command/services/outreach-sender-profile.service';
import { QualifyProspectService } from 'src/engine/core-modules/outreach-command/services/qualify-prospect.service';
import { LinkedinSelectionFetchService } from 'src/engine/core-modules/outreach-command/services/linkedin-selection-fetch.service';
import { PeopleApiModule } from 'src/engine/core-modules/people-api/people-api.module';
import { CompanyApiModule } from 'src/engine/core-modules/company-api/company-api.module';
import { JobsApiModule } from 'src/engine/core-modules/jobs-api/jobs-api.module';
import { PostsApiModule } from 'src/engine/core-modules/posts-api/posts-api.module';
import { JwtModule } from 'src/engine/core-modules/jwt/jwt.module';
import { OutreachCompaniesIndexWikiEnrichmentSource } from 'src/engine/core-modules/outreach-command/services/outreach-companies-index-wiki-enrichment.source';
import {
  OUTREACH_COMPANY_ENRICHMENT_SOURCES,
  OutreachCompanyEnrichmentCollectorService,
} from 'src/engine/core-modules/outreach-command/services/outreach-company-enrichment-collector.service';
import { OutreachCompanyProfileSummarizerService } from 'src/engine/core-modules/outreach-command/services/outreach-company-profile-summarizer.service';
import { OutreachSpreadsheetMappingService } from 'src/engine/core-modules/outreach-command/services/outreach-spreadsheet-mapping.service';
import { IcpBootstrapSummarizerService } from 'src/engine/core-modules/outreach-command/services/outreach-icp-bootstrap-summarizer.service';
import { OutreachCommandMaterializeService } from 'src/engine/core-modules/outreach-command/services/outreach-command-materialize.service';
import { OutreachMockLifecycleService } from 'src/engine/core-modules/outreach-command/services/outreach-mock-lifecycle.service';
import { OutreachInboundReplyClassifierService } from 'src/engine/core-modules/outreach-command/services/outreach-inbound-reply-classifier.service';
import { OutreachCompaniesCacheService } from 'src/engine/core-modules/outreach-command/services/outreach-companies-cache.service';
import { OutreachLinkedInPoolCompanyEnrichmentSource } from 'src/engine/core-modules/outreach-command/services/outreach-linkedin-pool-company-enrichment.source';
import { OutreachThrottleService } from 'src/engine/core-modules/outreach-command/services/outreach-throttle.service';
import { ProcessOutreachAiColumnChunkJob } from 'src/engine/core-modules/outreach-command/jobs/process-outreach-ai-column-chunk.job';
import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import { OutreachTableViewService } from 'src/engine/core-modules/outreach-command/services/outreach-table-view.service';
import { OutreachAiColumnService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column.service';
import { OtherFieldKeyModule } from 'src/engine/core-modules/other-field-key/other-field-key.module';
import { ChatTabWritesService } from 'src/engine/core-modules/outreach-command/services/chat-tab-writes.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { UndoChatOutreachService } from 'src/engine/core-modules/outreach-command/services/undo-chat-outreach.service';
import { OutreachPeopleCacheService } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { OutreachProjectCacheBackupService } from 'src/engine/core-modules/outreach-command/services/outreach-project-cache-backup.service';
import { OutreachProjectOutreachControlService } from 'src/engine/core-modules/outreach-command/services/outreach-project-outreach-control.service';
import { OutreachCandidateJourneyService } from 'src/engine/core-modules/outreach-command/services/outreach-candidate-journey.service';
import { OutreachDeferredResumeCronService } from 'src/engine/core-modules/outreach-command/services/outreach-deferred-resume-cron.service';
import { OutreachDeferredResumeService } from 'src/engine/core-modules/outreach-command/services/outreach-deferred-resume.service';
import { OutreachDeferredResumeJob } from 'src/engine/core-modules/outreach-command/jobs/outreach-deferred-resume.job';
import { RefreshPendingHitlAfterPromptChangeJob } from 'src/engine/core-modules/outreach-command/jobs/refresh-pending-hitl-after-prompt-change.job';
import { OutreachWorkflowRunFlowSyncService } from 'src/engine/core-modules/outreach-command/services/outreach-workflow-run-flow-sync.service';
import { OutreachWorkflowRunRepairService } from 'src/engine/core-modules/outreach-command/services/outreach-workflow-run-repair.service';
import { OutreachWikidataCompanyEnrichmentSource } from 'src/engine/core-modules/outreach-command/services/outreach-wikidata-company-enrichment.source';
import { ArxWebSearchModule } from 'src/engine/core-modules/arx-web-search/arx-web-search.module';
import { OutreachWebSearchCompanyEnrichmentSource } from 'src/engine/core-modules/outreach-command/services/outreach-web-search-company-enrichment.source';
import { OutreachWorkspaceAuthTokenService } from 'src/engine/core-modules/outreach-command/services/outreach-workspace-auth-token.service';
import { OutreachWorkspaceProfileProvisioningService } from 'src/engine/core-modules/outreach-command/services/outreach-workspace-profile-provisioning.service';
import { GraphQLExecutionModule } from 'src/engine/core-modules/graphql/graphql-execution.module';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { LogicFunctionExecutorModule } from 'src/engine/core-modules/logic-function/logic-function-executor/logic-function-executor.module';
import { CompaniesEsService } from 'src/engine/core-modules/org-chart/services/companies-es.service';
import { WikidataModule } from 'src/engine/core-modules/wikidata/wikidata.module';
import { WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';
import { ContactEnrichmentModule } from 'src/engine/core-modules/contact-enrichment/contact-enrichment.module';
import { GoogleCalendarModule } from 'src/engine/core-modules/calendar-events/google-calendar.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { PersonLinkModule } from 'src/modules/person-link/person-link.module';
import { WorkflowCommonModule } from 'src/modules/workflow/common/workflow-common.module';
import { WorkflowRunModule } from 'src/modules/workflow/workflow-runner/workflow-run/workflow-run.module';
import { OutreachCacheRealtimeModule } from 'src/engine/core-modules/outreach-command/outreach-cache-realtime.module';
// WorkflowRunnerModule is not imported here: it pulls ToolModule → OutreachCommand (cycle).
// Journey service resolves WorkflowRunnerWorkspaceService via ModuleRef instead.

@Module({
  imports: [
    TypeOrmModule.forFeature([WorkspaceEntity]),
    ArxWebSearchModule,
    AiBillingModule,
    GraphQLExecutionModule,
    AccountRateLimitModule,
    LogicFunctionExecutorModule,
    WorkspaceModificationsModule,
    CandidateSearchModule,
    LinkedInSearchModule,
    UnipilePoolModule,
    EnvironmentModule,
    FeatureFlagModule,
    OtherFieldKeyModule,
    FileModule,
    ApplicationModule,
    ApifyModule,
    WikidataModule,
    ApiKeyModule,
    PeopleApiModule,
    CompanyApiModule,
    JobsApiModule,
    PostsApiModule,
    JwtModule,
    CandidateSourcingModule,
    ContactEnrichmentModule,
    GoogleCalendarModule,
    WorkflowCommonModule,
    WorkflowRunModule,
    OutreachDecisionModule,
    OutreachCacheRealtimeModule,
    BrightDataModule,
    JudgeModule,
    MeteredLlmModule,
    PersonLinkModule,
    LinkedinProfileRuntimeModule,
  ],
  controllers: [OutreachCommandController, OutreachMockController],
  providers: [
    OutreachMemberAssignmentService,
    OutreachWarmOverlapService,
    OutreachCommandMaterializeService,
    OutreachMockLifecycleService,
    OutreachInboundReplyClassifierService,
    OutreachThrottleService,
    OutreachProjectCacheBackupService,
    OutreachCompaniesCacheService,
    OutreachPeopleCacheService,
    OutreachSpreadsheetMappingService,
    OutreachTabService,
    UndoChatOutreachService,
    SourcingLedgerService,
    ProjectSourcingMandateService,
    SourcingBudgetService,
    ChatTabWritesService,
    OutreachAiColumnService,
    OutreachAiColumnRunService,
    OutreachTableViewService,
    ProcessOutreachAiColumnChunkJob,
    CompaniesEsService,
    UnipileCompanyService,
    OutreachCompaniesIndexWikiEnrichmentSource,
    OutreachWikidataCompanyEnrichmentSource,
    OutreachLinkedInPoolCompanyEnrichmentSource,
    OutreachWebSearchCompanyEnrichmentSource,
    {
      provide: OUTREACH_COMPANY_ENRICHMENT_SOURCES,
      useFactory: (
        wikiSource: OutreachCompaniesIndexWikiEnrichmentSource,
        linkedInPoolSource: OutreachLinkedInPoolCompanyEnrichmentSource,
        wikidataSource: OutreachWikidataCompanyEnrichmentSource,
        webSearchSource: OutreachWebSearchCompanyEnrichmentSource,
      ) => [
        // Order: companies ES (free_company_dataset) → LinkedIn autocomplete → Wikidata → website web_search
        wikiSource,
        linkedInPoolSource,
        wikidataSource,
        webSearchSource,
      ],
      inject: [
        OutreachCompaniesIndexWikiEnrichmentSource,
        OutreachLinkedInPoolCompanyEnrichmentSource,
        OutreachWikidataCompanyEnrichmentSource,
        OutreachWebSearchCompanyEnrichmentSource,
      ],
    },
    OutreachCompanyEnrichmentCollectorService,
    OutreachCompanyProfileSummarizerService,
    IcpBootstrapSummarizerService,
    OutreachWorkspaceProfileProvisioningService,
    OutreachWorkspaceProfileBootstrapJob,
    OutreachWorkspaceAuthTokenService,
    EnsureOutreachProjectService,
    SearchPeopleForCompanyService,
    SearchPeopleService,
    SearchCompaniesService,
    SearchCrunchbaseCompaniesService,
    SearchJobsService,
    SearchPostsService,
    VisitLinkedinProfileService,
    FetchLinkedinMessagesService,
    FetchUserCommentsService,
    FetchCompanyDetailsService,
    UploadProfilesToCrmService,
    SaveOutreachPeopleToCrmService,
    SaveOutreachCompaniesToCrmService,
    OutreachTabDedupeService,
    OutreachTabExportService,
    UpsertCompaniesService,
    EnrichContactService,
    GetCalendarAvailabilityService,
    GetProjectAttachmentsService,
    NotifyMemberSystemEmailService,
    OutreachDraftTemplateService,
    CreateReferralCandidateService,
    OutreachCopyCandidatesService,
    OutreachFakeProfileDetectorService,
    OutreachFilterProfilesService,
    PlanLocalBusinessCityCoverageService,
    FetchAndUpsertLocalBusinessesService,
    ClassifyAndUpsertLocalPlacesService,
    OutreachMessagePersistService,
    OutreachLogicFunctionNativeExecutor,
    OutreachUnipilePacingService,
    OutreachSendWaveAdmissionService,
    OutreachCompanyDedupeService,
    OutreachProjectOutreachControlService,
    OutreachCandidateJourneyService,
    OutreachDeferredResumeService,
    OutreachDeferredResumeJob,
    OutreachDeferredResumeCronService,
    OutreachWorkflowRunFlowSyncService,
    OutreachWorkflowRunRepairService,
    RefreshPendingHitlAfterPromptChangeJob,
    OutreachInboundReplyWindowService,
    OutreachInboundEmailListener,
    OutreachSenderProfileService,
    QualifyProspectService,
    LinkedinSelectionFetchService,
  ],
  exports: [
    LinkedinProfileRuntimeModule,
    OutreachMemberAssignmentService,
    OutreachCommandMaterializeService,
    OutreachInboundReplyClassifierService,
    OutreachThrottleService,
    OutreachCompaniesCacheService,
    OutreachPeopleCacheService,
    OutreachSpreadsheetMappingService,
    OutreachTabService,
    UndoChatOutreachService,
    SourcingLedgerService,
    ProjectSourcingMandateService,
    SourcingBudgetService,
    ChatTabWritesService,
    OutreachAiColumnService,
    OutreachAiColumnRunService,
    OutreachTableViewService,
    OutreachWorkspaceProfileProvisioningService,
    EnsureOutreachProjectService,
    SearchPeopleForCompanyService,
    VisitLinkedinProfileService,
    FetchLinkedinMessagesService,
    FetchUserCommentsService,
    FetchCompanyDetailsService,
    UploadProfilesToCrmService,
    SaveOutreachPeopleToCrmService,
    SaveOutreachCompaniesToCrmService,
    UpsertCompaniesService,
    EnrichContactService,
    GetCalendarAvailabilityService,
    GetProjectAttachmentsService,
    NotifyMemberSystemEmailService,
    OutreachDraftTemplateService,
    CreateReferralCandidateService,
    OutreachCopyCandidatesService,
    OutreachFakeProfileDetectorService,
    OutreachFilterProfilesService,
    PlanLocalBusinessCityCoverageService,
    FetchAndUpsertLocalBusinessesService,
    ClassifyAndUpsertLocalPlacesService,
    OutreachMessagePersistService,
    OutreachLogicFunctionNativeExecutor,
    OutreachUnipilePacingService,
    OutreachProjectOutreachControlService,
    OutreachCandidateJourneyService,
    OutreachDeferredResumeService,
    OutreachWorkflowRunFlowSyncService,
    OutreachWorkflowRunRepairService,
    OutreachInboundReplyWindowService,
    OutreachSenderProfileService,
    QualifyProspectService,
    LinkedinSelectionFetchService,
    OutreachTabDedupeService,
    OutreachTabExportService,
  ],
})
export class OutreachCommandModule {}
