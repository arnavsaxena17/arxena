import { Module } from '@nestjs/common';

import { ApiKeyModule } from 'src/engine/core-modules/api-key/api-key.module';
import { OutreachCommandModule } from 'src/engine/core-modules/outreach-command/outreach-command.module';
import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { ArxenaSearchToolsConfigController } from 'src/engine/core-modules/arxena-tools/controllers/arxena-search-tools-config.controller';
import { BrightDataBusinessSearchController } from 'src/engine/core-modules/arxena-tools/controllers/bright-data-business-search.controller';
import { OutreachTabController } from 'src/engine/core-modules/arxena-tools/controllers/outreach-tab.controller';
import { ArxenaToolProvider } from 'src/engine/core-modules/arxena-tools/providers/arxena-tool.provider';
import { ArxenaInProcessRestTransportService } from 'src/engine/core-modules/arxena-tools/services/arxena-in-process-rest-transport.service';
import { ArxenaMcpBridgeService } from 'src/engine/core-modules/arxena-tools/services/arxena-mcp-bridge.service';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { OrgChartModule } from 'src/engine/core-modules/org-chart/org-chart.module';
import { SearchToolAvailabilityService } from 'src/engine/core-modules/arxena-tools/services/search-tool-availability.service';
import { SourcingModule } from 'src/engine/core-modules/sourcing/sourcing.module';
import { ToolModule } from 'src/engine/core-modules/tool/tool.module';
import { TwentyConfigModule } from 'src/engine/core-modules/twenty-config/twenty-config.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

@Module({
  imports: [
    ApiKeyModule,
    TokenModule,
    TwentyConfigModule,
    WorkspaceCacheStorageModule,
    // WriteSearchRowsToProjectTabService (search + projectId → tab)
    ToolModule,
    // The run budget the paid search tools read and charge
    OutreachCommandModule,
    // SourcingService records search rows into the tab and the ledger
    SourcingModule,
    // The LinkedIn and Harvest searches the library tools read pages from
    LinkedInSearchModule,
    OrgChartModule,
  ],
  controllers: [
    ArxenaSearchToolsConfigController,
    BrightDataBusinessSearchController,
    OutreachTabController,
  ],
  providers: [
    ArxenaMcpBridgeService,
    ArxenaToolProvider,
    ArxenaInProcessRestTransportService,
    SearchToolAvailabilityService,
  ],
  exports: [ArxenaToolProvider, ArxenaMcpBridgeService],
})
export class ArxenaToolsModule {}
