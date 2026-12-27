import { Module } from '@nestjs/common';

import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { UnipilePoolModule } from 'src/engine/core-modules/arx-chat/unipile-pool.module';
import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { CandidateSearchModule } from 'src/engine/core-modules/candidate-search/candidate-search.module';
import { SerpCompanySearchModule } from 'src/engine/core-modules/serp-company-search/serp-company-search.module';
import { LinkedInSearchModule } from 'src/engine/core-modules/linkedin-search/linkedin-search.module';
import { OrgChartModule } from 'src/engine/core-modules/org-chart/org-chart.module';
import { ThrottlerModule } from 'src/engine/core-modules/throttler/throttler.module';
import { TwentyConfigModule } from 'src/engine/core-modules/twenty-config/twenty-config.module';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { WorkspaceModificationsModule } from 'src/engine/core-modules/workspace-modifications/workspace-modifications.module';

import { PeopleApiController } from './people-api.controller';
import { PeopleApiService } from './people-api.service';
import { PeopleCompanyScopeResolver } from './services/people-company-scope.resolver';
import { PeopleLinkedInSourcingService } from './services/people-linkedin-sourcing.service';
import { PeopleLocationScopeResolver } from './services/people-location-scope.resolver';
import { PeopleNaturalLanguageParserService } from './services/people-natural-language-parser.service';
import { PeopleSalesNavAccountResolver } from './services/people-sales-nav-account.resolver';
import { PeopleSearchDataSourceResolver } from './services/people-search-data-source.resolver';

@Module({
  imports: [
    OrgChartModule,
    BrightDataModule,
    SerpCompanySearchModule,
    CandidateSearchModule,
    LinkedInSearchModule,
    UnipilePoolModule,
    AuthModule,
    BillingModule,
    MeteredLlmModule,
    WorkspaceCacheStorageModule,
    ThrottlerModule,
    TwentyConfigModule,
    WorkspaceModificationsModule,
  ],
  controllers: [PeopleApiController],
  providers: [
    PeopleApiService,
    PeopleCompanyScopeResolver,
    PeopleLocationScopeResolver,
    PeopleNaturalLanguageParserService,
    PeopleLinkedInSourcingService,
    PeopleSalesNavAccountResolver,
    PeopleSearchDataSourceResolver,
    JwtAuthGuard,
  ],
  exports: [PeopleApiService],
})
export class PeopleApiModule {}
