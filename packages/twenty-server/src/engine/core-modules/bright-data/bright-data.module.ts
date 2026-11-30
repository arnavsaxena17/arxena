import { Module } from '@nestjs/common';

import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { BrightDataBusinessSearchService } from 'src/engine/core-modules/bright-data/services/bright-data-business-search.service';
import { BrightDataBillingService } from 'src/engine/core-modules/bright-data/services/ludicrous/bright-data-billing.service';
import { BrightDataLudicrousPlannerService } from 'src/engine/core-modules/bright-data/services/ludicrous/bright-data-ludicrous-planner.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';
import { JudgeModule } from 'src/engine/core-modules/judge/judge.module';
import { SerpModule } from 'src/engine/core-modules/bright-data/serp.module';
import { TitleTaxonomyModule } from 'src/engine/core-modules/title-taxonomy/title-taxonomy.module';
import { WorkspaceCacheModule } from 'src/engine/workspace-cache/workspace-cache.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

import { BrightDataGoogleMapsPlacesService } from './services/bright-data-google-maps-places.service';
import { BrightDataLinkedinProfileScrapeService } from './services/bright-data-linkedin-profile-scrape.service';
import { BrightDataLinkedinPeopleSearchService } from './services/bright-data-linkedin-people-search.service';
import { BrightDataResidentialProxyService } from './services/bright-data-residential-proxy.service';
import { BrightDataUnlockerService } from './services/bright-data-unlocker.service';

@Module({
  imports: [
    TitleTaxonomyModule,
    AuthModule,
    WorkspaceCacheStorageModule,
    BillingModule,
    AiBillingModule,
    AiModelsModule,
    WorkspaceCacheModule,
    SerpModule,
    JudgeModule,
  ],
  providers: [
    JwtAuthGuard,
    BrightDataResidentialProxyService,
    BrightDataUnlockerService,
    BrightDataLinkedinPeopleSearchService,
    BrightDataLinkedinProfileScrapeService,
    BrightDataGoogleMapsPlacesService,
    BrightDataBusinessSearchService,
    BrightDataBillingService,
    BrightDataLudicrousPlannerService,
  ],
  exports: [
    SerpModule,
    BrightDataResidentialProxyService,
    BrightDataUnlockerService,
    BrightDataLinkedinPeopleSearchService,
    BrightDataLinkedinProfileScrapeService,
    BrightDataGoogleMapsPlacesService,
    BrightDataBusinessSearchService,
    BrightDataBillingService,
    // The natural-language to filter step, for the Bright Data tool
    BrightDataLudicrousPlannerService,
  ],
})
export class BrightDataModule {}
