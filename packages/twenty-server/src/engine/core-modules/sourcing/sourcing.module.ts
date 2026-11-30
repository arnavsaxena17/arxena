import { Module } from '@nestjs/common';

import { ArxWebSearchModule } from 'src/engine/core-modules/arx-web-search/arx-web-search.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { OrgChartModule } from 'src/engine/core-modules/org-chart/org-chart.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { RunSourcingQueryTool } from 'src/engine/core-modules/sourcing/run-sourcing-query.tool';
import { SourcingEvalService } from 'src/engine/core-modules/sourcing/sourcing-eval.service';
import { SourcingRunStore } from 'src/engine/core-modules/sourcing/sourcing-run.store';
import { SourcingController } from 'src/engine/core-modules/sourcing/sourcing.controller';
import { SourcingService } from 'src/engine/core-modules/sourcing/sourcing.service';
import { BrightDataSource } from 'src/engine/core-modules/sourcing/sources/bright-data.source';
import { HarvestSource } from 'src/engine/core-modules/sourcing/sources/harvest.source';
import { LinkedinSource } from 'src/engine/core-modules/sourcing/sources/linkedin.source';
import { SerpSource } from 'src/engine/core-modules/sourcing/sources/serp.source';
import { WebLlmSource } from 'src/engine/core-modules/sourcing/sources/web-llm.source';
import { SearchBrightDataBusinessTool } from 'src/engine/core-modules/tool/tools/bright-data-business-search-tool/search-bright-data-business-tool';
import { ToolModule } from 'src/engine/core-modules/tool/tool.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';

@Module({
  imports: [
    AiBillingModule,
    // SourcingJudgeService, the one judge every search uses
    JudgeModule,
    // The ledger and the run budget every search records into
    OutreachCommandModule,
    // WriteSearchRowsToProjectTabService (search rows → project tab)
    ToolModule,
    // LinkedInSearchService and UnipileSearchAccountResolver (LinkedinSource)
    LinkedInSearchModule,
    // HarvestLinkedinService (HarvestSource)
    OrgChartModule,
    // BrightDataBusinessSearchService and BrightDataSerpService
    BrightDataModule,
    // ArxWebSearchService (WebLlmSource)
    ArxWebSearchModule,
  ],
  controllers: [SourcingController],
  providers: [
    SourcingService,
    SourcingEvalService,
    SourcingRunStore,
    LinkedinSource,
    HarvestSource,
    BrightDataSource,
    SerpSource,
    WebLlmSource,
    RunSourcingQueryTool,
    // Workflows and REST call it; it runs on the same pipeline
    SearchBrightDataBusinessTool,
  ],
  exports: [
    SourcingService,
    SourcingEvalService,
    SourcingRunStore,
    RunSourcingQueryTool,
    SearchBrightDataBusinessTool,
  ],
})
export class SourcingModule {}
