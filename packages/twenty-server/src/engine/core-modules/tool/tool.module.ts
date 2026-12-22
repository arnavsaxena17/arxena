import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { ApplicationModule } from 'src/engine/core-modules/application/application.module';
import { UnipilePoolModule } from 'src/engine/core-modules/arx-chat/unipile-pool.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { CandidateDataSourcesModule } from 'src/engine/core-modules/candidate-data-sources/candidate-data-sources.module';
import { CredentialVaultModule } from 'src/engine/core-modules/credential-vault/credential-vault.module';
import { NaukriMfaModule } from 'src/engine/core-modules/naukri-mfa/naukri-mfa.module';
import { FeatureFlagModule } from 'src/engine/core-modules/feature-flag/feature-flag.module';
import { FileEntity } from 'src/engine/core-modules/file/entities/file.entity';
import { FileModule } from 'src/engine/core-modules/file/file.module';
import { JwtModule } from 'src/engine/core-modules/jwt/jwt.module';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { LocalBusinessDataModule } from 'src/engine/core-modules/local-business-data/local-business-data.module';
import { OrgChartModule } from 'src/engine/core-modules/org-chart/org-chart.module';
import { LinkedinQueryGenerationModule } from 'src/engine/core-modules/linkedin-query-generation/linkedin-query-generation.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { OUTREACH_SAMPLE_MESSAGE_DRAFTER } from 'src/engine/core-modules/outreach-command/types/outreach-sample-message.types';
import { SecureHttpClientModule } from 'src/engine/core-modules/secure-http-client/secure-http-client.module';
import { TheOfficialBoardModule } from 'src/engine/core-modules/theofficialboard/theofficialboard.module';
import { TheOrgModule } from 'src/engine/core-modules/theorg/theorg.module';
import { TitleTaxonomyModule } from 'src/engine/core-modules/title-taxonomy/title-taxonomy.module';
import { ToolOutputSpillService } from 'src/engine/core-modules/tool/services/tool-output-spill.service';
import { CreateCalendarEventTool } from 'src/engine/core-modules/tool/tools/calendar-tool/create-calendar-event-tool';
import { CodeInterpreterTool } from 'src/engine/core-modules/tool/tools/code-interpreter-tool/code-interpreter-tool';
import { ResolveCompanyFromRawNameTool } from 'src/engine/core-modules/tool/tools/company-name-resolver-tool/resolve-company-from-raw-name-tool';
import { ComputerTool } from 'src/engine/core-modules/tool/tools/computer-tool/computer-tool';
import { DeleteCredentialTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/delete-credential-tool';
import { CheckNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/check-naukri-mfa-login.tool';
import { StartNaukriMfaLoginTool } from 'src/engine/core-modules/tool/tools/naukri-mfa-tool/start-naukri-mfa-login.tool';
import { ListCredentialsTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/list-credentials-tool';
import { RequestCredentialTool } from 'src/engine/core-modules/tool/tools/credential-vault-tool/request-credential-tool';
import { DraftEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/draft-email-tool';
import { EmailComposerService } from 'src/engine/core-modules/tool/tools/email-tool/email-composer.service';
import { SendEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/send-email-tool';
import { FetchProfilesTool } from 'src/engine/core-modules/tool/tools/fetch-profiles-tool/fetch-profiles-tool';
import { FetchProfilesService } from 'src/engine/core-modules/tool/tools/fetch-profiles-tool/fetch-profiles.service';
import { FindPeopleByCompanyTool } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-by-company-tool';
import { FindPeopleCascadeService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-cascade.service';
import { FindPeopleGoogleSearchService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-google-search.service';
import { FindPeopleRunService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-run.service';
import { FindPeopleSerpSourcesService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/find-people-serp-sources.service';
import { GoogleResultExtractionService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/google-result-extraction.service';
import { LinkedinProfileResolverService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/linkedin-profile-resolver.service';
import { ProcessFindPeopleChunkJob } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/process-find-people-chunk.job';
import { UnipileCompanyUrlResolverService } from 'src/engine/core-modules/tool/tools/find-people-by-company-tool/unipile-company-url-resolver.service';
import { HighlightOrgChartTool } from 'src/engine/core-modules/tool/tools/highlight-org-chart-tool/highlight-org-chart-tool';
import { HttpTool } from 'src/engine/core-modules/tool/tools/http-tool/http-tool';
import { GetLocalBusinessDetailsTool } from 'src/engine/core-modules/tool/tools/local-business-data-tool/get-local-business-details-tool';
import { SearchLocalBusinessesTool } from 'src/engine/core-modules/tool/tools/local-business-data-tool/search-local-businesses-tool';
import { NavigateAppTool } from 'src/engine/core-modules/tool/tools/navigate-tool/navigate-app-tool';
import { ExtractJsonPathsTool } from 'src/engine/core-modules/tool/tools/output-navigation-tool/extract-json-paths-tool';
import { SearchOutputTool } from 'src/engine/core-modules/tool/tools/output-navigation-tool/search-output-tool';
import {
  ApplyOutreachTableViewTool,
  CancelOutreachAiColumnRunTool,
  GenerateOutreachTableViewTool,
  GetOutreachAiColumnRunStatusTool,
  GetOutreachTabTool,
  PreviewOutreachAiColumnTool,
  ReadProjectCompaniesTool,
  ReadProjectPeopleTool,
  RemoveOutreachAiColumnTool,
  RunOutreachAiColumnTool,
} from 'src/engine/core-modules/tool/tools/outreach-ai-column-tool/outreach-ai-column-tools';
import { OutreachSampleMessageService } from 'src/engine/core-modules/tool/tools/outreach-sample-message-tool/outreach-sample-message.service';
import { PreviewSampleMessageColumnTool } from 'src/engine/core-modules/tool/tools/outreach-sample-message-tool/preview-sample-message-column-tool';
import { SaveCompaniesToCrmTool } from 'src/engine/core-modules/tool/tools/outreach-save-companies-to-crm-tool/save-companies-to-crm-tool';
import { SavePeopleToCrmTool } from 'src/engine/core-modules/tool/tools/outreach-save-people-to-crm-tool/save-people-to-crm-tool';
import { NaukriSandboxBrowserService } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/naukri-sandbox-browser.service';
import {
  ImportOutreachSpreadsheetTool,
  InspectOutreachSpreadsheetTool,
} from 'src/engine/core-modules/tool/tools/outreach-spreadsheet-import-tool/outreach-spreadsheet-import-tool';
import { StartOutreachTool } from 'src/engine/core-modules/tool/tools/outreach-start-tool/start-outreach-tool';
import { OutreachTabTool } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/outreach-tab-tool';
import { WriteSearchRowsToProjectTabService } from 'src/engine/core-modules/tool/tools/outreach-tab-tool/write-search-rows-to-project-tab.service';
import { UpsertOutreachTargetCompaniesTool } from 'src/engine/core-modules/tool/tools/outreach-target-companies-tool/upsert-outreach-target-companies-tool';
import { UpsertOutreachTargetPeopleTool } from 'src/engine/core-modules/tool/tools/outreach-target-people-tool/upsert-outreach-target-people-tool';
import { GetProjectCostsTool } from 'src/engine/core-modules/tool/tools/project-costs-tool/get-project-costs-tool';
import { ResolveLinkedinUrlTool } from 'src/engine/core-modules/tool/tools/resolve-linkedin-url-tool/resolve-linkedin-url-tool';
import { SearchHelpCenterTool } from 'src/engine/core-modules/tool/tools/search-help-center-tool/search-help-center-tool';
import { SendFilesTool } from 'src/engine/core-modules/tool/tools/send-files-tool/send-files-tool';
import { GetSourcingLedgerTool } from 'src/engine/core-modules/tool/tools/sourcing-ledger-tool/get-sourcing-ledger-tool';
import { AcceptLinkedinReceivedInvitationTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/accept-linkedin-received-invitation-tool';
import { CommentOnLinkedinPostTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/comment-on-linkedin-post-tool';
import { FetchLinkedinActivityTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/fetch-linkedin-activity-tool';
import { FollowLinkedinProfileTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/follow-linkedin-profile-tool';
import { LikeLinkedinPostTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/like-linkedin-post-tool';
import { SendLinkedinConnectionRequestTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-linkedin-connection-request-tool';
import { SendLinkedinInmailTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-linkedin-inmail-tool';
import { SendLinkedinMessageTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-linkedin-message-tool';
import { SendLinkedinVoiceNoteTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-linkedin-voice-note-tool';
import { SendWhatsappMessageTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/send-whatsapp-message-tool';
import { ViewLinkedinProfileTool } from 'src/engine/core-modules/tool/tools/unipile-messaging-tool/view-linkedin-profile-tool';
import { WriteLinkedinUrlTool } from 'src/engine/core-modules/tool/tools/write-linkedin-url-tool/write-linkedin-url-tool';
import { AgentEntity } from 'src/engine/metadata-modules/ai/ai-agent/entities/agent.entity';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';
import { ConnectedAccountEntity } from 'src/engine/metadata-modules/connected-account/entities/connected-account.entity';
import { WorkspaceManyOrAllFlatEntityMapsCacheModule } from 'src/engine/metadata-modules/flat-entity/services/workspace-many-or-all-flat-entity-maps-cache.module';
import { NavigationMenuItemModule } from 'src/engine/metadata-modules/navigation-menu-item/navigation-menu-item.module';
import { ObjectMetadataModule } from 'src/engine/metadata-modules/object-metadata/object-metadata.module';
import { ViewModule } from 'src/engine/metadata-modules/view/view.module';
import { provideWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/provide-workspace-scoped-repository';
import { CalendarEventCreationManagerModule } from 'src/modules/calendar/calendar-event-creation-manager/calendar-event-creation-manager.module';
import { MessagingImportManagerModule } from 'src/modules/messaging/message-import-manager/messaging-import-manager.module';
import { MessagingSendManagerModule } from 'src/modules/messaging/message-outbound-manager/messaging-send-manager.module';
@Module({
  imports: [
    TitleTaxonomyModule,
    AiModelsModule,
    AiBillingModule,
    MessagingImportManagerModule,
    MessagingSendManagerModule,
    CalendarEventCreationManagerModule,
    TypeOrmModule.forFeature([FileEntity, ConnectedAccountEntity, AgentEntity]),
    ApplicationModule,
    FeatureFlagModule,
    FileModule,
    JwtModule,
    SecureHttpClientModule,
    ObjectMetadataModule,
    ViewModule,
    NavigationMenuItemModule,
    WorkspaceManyOrAllFlatEntityMapsCacheModule,
    UnipilePoolModule,
    BrightDataModule,
    CandidateDataSourcesModule,
    CredentialVaultModule,
    NaukriMfaModule,
    // SourcingJudgeService for find_people_by_company and fetch_linkedin_profiles
    JudgeModule,
    LocalBusinessDataModule,
    OrgChartModule,
    // Unipile's LinkedIn parameter search, used to resolve a company's
    // LinkedIn URL before paying Harvest's company search for it
    LinkedInSearchModule,
    // TheOrg / The Official Board people for the SERP-side sources; both read
    // BrightDataModule, which already refers back here
    TheOrgModule,
    TheOfficialBoardModule,
    // WorkflowRunner → executor actions → ToolModule → OutreachCommand (cycle)
    OutreachCommandModule,
    LinkedinQueryGenerationModule,
  ],
  providers: [
    HttpTool,
    SendEmailTool,
    DraftEmailTool,
    CreateCalendarEventTool,
    SendLinkedinConnectionRequestTool,
    SendLinkedinInmailTool,
    SendLinkedinMessageTool,
    FetchLinkedinActivityTool,
    CommentOnLinkedinPostTool,
    SendLinkedinVoiceNoteTool,
    ViewLinkedinProfileTool,
    FollowLinkedinProfileTool,
    LikeLinkedinPostTool,
    AcceptLinkedinReceivedInvitationTool,
    SendWhatsappMessageTool,
    SearchLocalBusinessesTool,
    OutreachTabTool,
    WriteSearchRowsToProjectTabService,
    GetLocalBusinessDetailsTool,
    ResolveCompanyFromRawNameTool,
    EmailComposerService,
    SearchHelpCenterTool,
    CodeInterpreterTool,
    ComputerTool,
    RequestCredentialTool,
    ListCredentialsTool,
    DeleteCredentialTool,
    StartNaukriMfaLoginTool,
    CheckNaukriMfaLoginTool,
    SendFilesTool,
    NavigateAppTool,
    HighlightOrgChartTool,
    UpsertOutreachTargetCompaniesTool,
    UpsertOutreachTargetPeopleTool,
    InspectOutreachSpreadsheetTool,
    ImportOutreachSpreadsheetTool,
    SaveCompaniesToCrmTool,
    SavePeopleToCrmTool,
    NaukriSandboxBrowserService,
    StartOutreachTool,
    FindPeopleByCompanyTool,
    FetchProfilesService,
    FetchProfilesTool,
    ResolveLinkedinUrlTool,
    WriteLinkedinUrlTool,
    GetProjectCostsTool,
    GetSourcingLedgerTool,
    FindPeopleCascadeService,
    UnipileCompanyUrlResolverService,
    FindPeopleRunService,
    ProcessFindPeopleChunkJob,
    FindPeopleGoogleSearchService,
    FindPeopleSerpSourcesService,
    GoogleResultExtractionService,
    LinkedinProfileResolverService,
    GetOutreachTabTool,
    ReadProjectPeopleTool,
    ReadProjectCompaniesTool,
    PreviewOutreachAiColumnTool,
    RunOutreachAiColumnTool,
    GetOutreachAiColumnRunStatusTool,
    CancelOutreachAiColumnRunTool,
    RemoveOutreachAiColumnTool,
    GenerateOutreachTableViewTool,
    ApplyOutreachTableViewTool,
    PreviewSampleMessageColumnTool,
    ExtractJsonPathsTool,
    SearchOutputTool,
    ToolOutputSpillService,
    OutreachSampleMessageService,
    {
      provide: OUTREACH_SAMPLE_MESSAGE_DRAFTER,
      useExisting: OutreachSampleMessageService,
    },
    provideWorkspaceScopedRepository(FileEntity),
    provideWorkspaceScopedRepository(AgentEntity),
  ],
  exports: [
    HttpTool,
    SendEmailTool,
    DraftEmailTool,
    CreateCalendarEventTool,
    SendLinkedinConnectionRequestTool,
    SendLinkedinInmailTool,
    SendLinkedinMessageTool,
    FetchLinkedinActivityTool,
    CommentOnLinkedinPostTool,
    SendLinkedinVoiceNoteTool,
    ViewLinkedinProfileTool,
    FollowLinkedinProfileTool,
    LikeLinkedinPostTool,
    AcceptLinkedinReceivedInvitationTool,
    SendWhatsappMessageTool,
    SearchLocalBusinessesTool,
    OutreachTabTool,
    WriteSearchRowsToProjectTabService,
    GetLocalBusinessDetailsTool,
    ResolveCompanyFromRawNameTool,
    EmailComposerService,
    SearchHelpCenterTool,
    CodeInterpreterTool,
    ComputerTool,
    RequestCredentialTool,
    ListCredentialsTool,
    DeleteCredentialTool,
    StartNaukriMfaLoginTool,
    CheckNaukriMfaLoginTool,
    SendFilesTool,
    NavigateAppTool,
    HighlightOrgChartTool,
    UpsertOutreachTargetCompaniesTool,
    UpsertOutreachTargetPeopleTool,
    InspectOutreachSpreadsheetTool,
    ImportOutreachSpreadsheetTool,
    SaveCompaniesToCrmTool,
    SavePeopleToCrmTool,
    // NaukriSource drives the same sandbox tab
    NaukriSandboxBrowserService,
    StartOutreachTool,
    FindPeopleByCompanyTool,
    FetchProfilesTool,
    ResolveLinkedinUrlTool,
    WriteLinkedinUrlTool,
    GetProjectCostsTool,
    GetSourcingLedgerTool,
    GetOutreachTabTool,
    ReadProjectPeopleTool,
    ReadProjectCompaniesTool,
    PreviewOutreachAiColumnTool,
    RunOutreachAiColumnTool,
    GetOutreachAiColumnRunStatusTool,
    CancelOutreachAiColumnRunTool,
    RemoveOutreachAiColumnTool,
    GenerateOutreachTableViewTool,
    ApplyOutreachTableViewTool,
    PreviewSampleMessageColumnTool,
    ExtractJsonPathsTool,
    SearchOutputTool,
    ToolOutputSpillService,
  ],
})
export class ToolModule {}
