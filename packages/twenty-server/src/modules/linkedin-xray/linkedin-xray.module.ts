import { Module } from '@nestjs/common';

import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { BrightDataModule } from 'src/engine/core-modules/bright-data/bright-data.module';
import { GraphQLExecutionModule } from 'src/engine/core-modules/graphql/graphql-execution.module';
import { MessageQueueModule } from 'src/engine/core-modules/message-queue/message-queue.module';
import { TitleTaxonomyModule } from 'src/engine/core-modules/title-taxonomy/title-taxonomy.module';
import { LinkedinXrayController } from 'src/modules/linkedin-xray/linkedin-xray.controller';
import { LinkedinXrayProgressController } from 'src/modules/linkedin-xray/linkedin-xray-progress.controller';
import { LinkedinXrayPeopleResultsQueueProcessor } from 'src/modules/linkedin-xray/jobs/fetch-linkedin-xray-people-results.job';
import { LinkedinXrayPeopleResultsJobService } from 'src/modules/linkedin-xray/services/linkedin-xray-people-results-job.service';
import { LinkedinXrayProgressPubSubService } from 'src/modules/linkedin-xray/services/linkedin-xray-progress-pubsub.service';
import { LinkedinXrayService } from 'src/modules/linkedin-xray/linkedin-xray.service';

@Module({
  imports: [
    BrightDataModule,
    MessageQueueModule,
    GraphQLExecutionModule,
    TitleTaxonomyModule,
    AuthModule,
    MeteredLlmModule,
    WorkspaceCacheStorageModule,
  ],
  controllers: [LinkedinXrayController, LinkedinXrayProgressController],
  providers: [
    LinkedinXrayService,
    LinkedinXrayPeopleResultsJobService,
    LinkedinXrayPeopleResultsQueueProcessor,
    LinkedinXrayProgressPubSubService,
  ],
  exports: [LinkedinXrayService, LinkedinXrayPeopleResultsJobService],
})
export class LinkedinXrayModule {}
