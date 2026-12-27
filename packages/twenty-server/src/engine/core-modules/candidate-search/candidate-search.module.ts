import { Module } from '@nestjs/common';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { BillingModule } from 'src/engine/core-modules/billing/billing.module';
import { CandidateScoringService } from 'src/engine/core-modules/candidate-search/services/candidate-scoring.service';
import { CandidateSearchBaseService } from 'src/engine/core-modules/candidate-search/services/candidate-search-base.service';
import { ResultValidationService } from 'src/engine/core-modules/candidate-search/services/result-validation.service';
import { SearchExecutionService } from 'src/engine/core-modules/candidate-search/services/search-execution.service';
import { SearchParameterGenerationService } from 'src/engine/core-modules/candidate-search/services/search-parameter-generation.service';
import { StreamProcessingService } from 'src/engine/core-modules/candidate-search/services/stream-processing.service';
import { CandidateDataService } from 'src/engine/core-modules/candidate-sourcing/services/candidate-data.service';
import { EnvironmentModule } from 'src/engine/core-modules/environment/environment.module';
import { LinkedinQueryGenerationService } from 'src/engine/core-modules/linkedin-query-generation/services/linkedin-query-generation.service';
import { LinkedInHtmlParserService } from 'src/engine/core-modules/linkedin-search/services/linkedin-html-parser.service';
import { UnipilePoolModule } from '../arx-chat/unipile-pool.module';
import { CandidateAvatarModule } from '../candidate-avatar/candidate-avatar.module';
import { CandidateDataSourcesModule } from '../candidate-data-sources/candidate-data-sources.module';
import { CandidateSourcingModule } from '../candidate-sourcing/candidate-sourcing.module';
import { GraphQLExecutionModule } from '../graphql/graphql-execution.module';
import { LinkedInSearchModule } from '../linkedin-search/linkedin-search.module';
import { WorkspaceModificationsModule } from '../workspace-modifications/workspace-modifications.module';
import { ApolloSearchController } from './controllers/apollo-search.controller';
// import { CandidateSearchPipelineController } from './controllers/candidate-search-pipeline.controller';
import { CandidateSearchController } from './controllers/candidate-search.controller';
import { SearchParametersPrompts } from './prompts/search-parameters-prompts';
import { ApolloIoRestService } from './services/apollo-io-rest.service';
import { ApolloPeopleSearchTransformerService } from './services/apollo-people-search-transformer.service';
import { BooltreeHintService } from './services/booltree-hint.service';
import { ClassifyMessageService } from './services/classify-message.service';
import { CleanupService } from './services/cleanup.service';
import { CompanyExpanderService } from './services/company-expander.service';
import { JobDescriptionService } from './services/job-description.service';
import { JobTitleExpanderService } from './services/job-title-expander.service';
import { OrgChartIntentService } from './services/org-chart-intent.service';
import { OrgchartLinkedInQueryRouterService } from './services/orgchart-linkedin-query-router.service';
import { PythonQueryGenerationService } from './services/python-query-generation.service';
import { RequirementAnalyzerService } from './services/requirement-analyzer.service';
import { SearchIntentRouterService } from './services/search-intent-router.service';
import { SearchResponseBuilderService } from './services/search-response-builder.service';
import { SearchResultsCacheService } from './services/search-results-cache.service';
import { StrategyExecutionService } from './services/strategy-execution.service';
import { TitleTaxonomyModule } from 'src/engine/core-modules/title-taxonomy/title-taxonomy.module';
import { AiBillingModule } from 'src/engine/metadata-modules/ai/ai-billing/ai-billing.module';
import { AiModelsModule } from 'src/engine/metadata-modules/ai/ai-models/ai-models.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { FileUtils } from './utils/file.utils';
import { LinkedinParameterResolver } from './utils/linkedin-parameter-resolver.util';
import { ParameterSanitizer } from './utils/parameter-sanitizer.util';
import { OrgchartUnipileShardPlannerService } from './services/orgchart-unipile-shard-planner.service';
@Module({
  imports: [
    TitleTaxonomyModule,
    BillingModule,
    CandidateAvatarModule,
    CandidateDataSourcesModule,
    EnvironmentModule,
    LinkedInSearchModule,
    UnipilePoolModule,
    WorkspaceModificationsModule,
    WorkspaceCacheStorageModule,
    MeteredLlmModule,
    AiBillingModule,
    AiModelsModule,
    CandidateSourcingModule,
    GraphQLExecutionModule,
  ],
  controllers: [
    CandidateSearchController,
    // CandidateSearchPipelineController,
    ApolloSearchController,
  ],
  providers: [
    CandidateSearchBaseService,
    StreamProcessingService,
    SearchParameterGenerationService,
    CandidateDataService,
    SearchExecutionService,
    CandidateScoringService,
    LinkedinQueryGenerationService,
    LinkedInHtmlParserService,
    ResultValidationService,
    JobDescriptionService,
    LinkedinParameterResolver,
    // SearchGenerationService,
    ParameterSanitizer,
    FileUtils,
    SearchParametersPrompts,
    // QuerySimplificationService,
    RequirementAnalyzerService,
    SearchIntentRouterService,
    JobTitleExpanderService,
    PythonQueryGenerationService,
    CompanyExpanderService,
    BooltreeHintService,
    CleanupService,
    ClassifyMessageService,
    SearchResponseBuilderService,
    StrategyExecutionService,
    SearchResultsCacheService,
    ApolloIoRestService,
    ApolloPeopleSearchTransformerService,
    OrgChartIntentService,
    OrgchartLinkedInQueryRouterService,
    OrgchartUnipileShardPlannerService,
    // Executive search enhancement services
  ],
  exports: [
    CandidateSearchBaseService,
    SearchExecutionService,
    SearchParameterGenerationService,
    RequirementAnalyzerService,
    SearchIntentRouterService,
    SearchResponseBuilderService,
    StrategyExecutionService,
    OrgchartLinkedInQueryRouterService,
    OrgchartUnipileShardPlannerService,
    JobDescriptionService,
    LinkedinQueryGenerationService,
    ResultValidationService,
    StreamProcessingService,
    ApolloIoRestService,
    ApolloPeopleSearchTransformerService,
    PythonQueryGenerationService,
    OrgChartIntentService,
    TitleTaxonomyModule,
    LinkedinParameterResolver,
  ],
})
export class CandidateSearchModule {}
