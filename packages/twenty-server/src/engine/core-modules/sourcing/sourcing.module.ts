import { Module } from '@nestjs/common';

import { CandidateDataSourcesModule } from 'src/engine/core-modules/candidate-data-sources/candidate-data-sources.module';
import { UnipilePoolModule } from 'src/engine/core-modules/arx-chat/unipile-pool.module';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { ExtensionBridgeModule } from 'src/engine/core-modules/extension-bridge/extension-bridge.module';
import { ArxWebSearchModule } from 'src/engine/core-modules/arx-web-search/arx-web-search.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { OUTREACH_JUDGE_RUNNER } from 'src/engine/core-modules/outreach-command/types/outreach-judge-runner.types';
import { MergeProjectPeopleTool } from 'src/engine/core-modules/sourcing/merge-projects/merge-project-people.tool';
import { JudgeSelectedController } from 'src/engine/core-modules/sourcing/rejudge/judge-selected.controller';
import { RejudgePeopleService } from 'src/engine/core-modules/sourcing/rejudge/rejudge-people.service';
import { RejudgeProjectPeopleTool } from 'src/engine/core-modules/sourcing/rejudge/rejudge-project-people.tool';
import { MapTargetSeatsTool } from 'src/engine/core-modules/sourcing/target-hunt/map-target-seats.tool';
import { OpenPassedProfilesTool } from 'src/engine/core-modules/sourcing/enrich/open-passed-profiles.tool';
import { SourcingSearchToolsService } from 'src/engine/core-modules/sourcing/search-tools/sourcing-search-tools.service';
import { SourcingEvalService } from 'src/engine/core-modules/sourcing/sourcing-eval.service';
import { SourcingRunStore } from 'src/engine/core-modules/sourcing/sourcing-run.store';
import { SourcingController } from 'src/engine/core-modules/sourcing/sourcing.controller';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { SourcingEnrichPassesJob } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.job';
import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';
import { NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { NaukriSessionGuardService } from 'src/engine/core-modules/sourcing/sources/naukri-session-guard.service';
import { NaukriMfaModule } from 'src/engine/core-modules/naukri-mfa/naukri-mfa.module';
import { CredentialVaultModule } from 'src/engine/core-modules/credential-vault/credential-vault.module';
import { SaveNaukriProfileTool } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/save-naukri-profile-tool';
import { SearchBrightDataBusinessTool } from 'src/engine/core-modules/tool/tools/bright-data-business-search-tool/search-bright-data-business-tool';
import { ToolModule } from 'src/engine/core-modules/tool/tool.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';

@Module({
  imports: [
    // JwtAuthGuard on JudgeSelectedController reads the workspace cache
    WorkspaceCacheStorageModule,
    AiBillingModule,
    // SourcingJudgeService, the one judge every search uses
    JudgeModule,
    // The ledger and the run budget every search records into
    OutreachCommandModule,
    // WriteSearchRowsToProjectTabService (search rows → project tab)
    ToolModule,
    // UnipileSearchAccountResolver (SourcingEnrichPassesService)
    LinkedInSearchModule,
    // BrightDataBusinessSearchService and BrightDataSerpService
    BrightDataModule,
    // ArxWebSearchService (search_web_list)
    ArxWebSearchModule,
    // The Naukri transformers (NaukriSource); NaukriSandboxBrowserService
    // comes from ToolModule
    CandidateDataSourcesModule,
    // Enrichment of passes: Unipile profile reads, the member token and the
    // sandbox extension's socket room
    UnipilePoolModule,
    TokenModule,
    ExtensionBridgeModule,
    // An expired Naukri session is logged back in from the stored login
    NaukriMfaModule,
    CredentialVaultModule,
  ],
  controllers: [SourcingController, JudgeSelectedController],
  providers: [
    SourcingService,
    SourcingEvalService,
    SourcingRunStore,
    NaukriSource,
    NaukriSessionGuardService,
    SourcingEnrichPassesService,
    SourcingEnrichPassesJob,
    RejudgePeopleService,
    { provide: OUTREACH_JUDGE_RUNNER, useExisting: RejudgePeopleService },
    RejudgeProjectPeopleTool,
    MergeProjectPeopleTool,
    MapTargetSeatsTool,
    OpenPassedProfilesTool,
    SourcingSearchToolsService,
    // Raw Naukri payloads, recorded through SourcingService
    SaveNaukriProfileTool,
    // Workflows and REST call it; it runs on the same pipeline
    SearchBrightDataBusinessTool,
  ],
  exports: [
    SourcingService,
    SourcingEvalService,
    SourcingRunStore,
    RejudgeProjectPeopleTool,
    MergeProjectPeopleTool,
    MapTargetSeatsTool,
    OpenPassedProfilesTool,
    SourcingSearchToolsService,
    SaveNaukriProfileTool,
    SearchBrightDataBusinessTool,
  ],
})
export class SourcingModule {}
