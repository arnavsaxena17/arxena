import { Module } from '@nestjs/common';

import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { CandidateSearchModule } from 'src/engine/core-modules/candidate-search/candidate-search.module';
import { LinkedinQueryGenerationController } from 'src/engine/core-modules/linkedin-query-generation/controllers/linkedin-query-generation.controller';
import { LinkedinQueryGenerationService } from 'src/engine/core-modules/linkedin-query-generation/services/linkedin-query-generation.service';

@Module({
  imports: [
    AuthModule,
    CandidateSearchModule,
    MeteredLlmModule,
    WorkspaceCacheStorageModule,
  ],
  controllers: [LinkedinQueryGenerationController],
  providers: [LinkedinQueryGenerationService],
  exports: [LinkedinQueryGenerationService],
})
export class LinkedinQueryGenerationModule {}
