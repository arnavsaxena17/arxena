import { Module } from '@nestjs/common';

import { AuthModule } from 'src/engine/core-modules/auth/auth.module';
import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

import { SearchModelsController } from './controllers/search-models.controller';
import { SearchModelsService } from './services/search-models.service';

@Module({
  imports: [AuthModule, MeteredLlmModule, WorkspaceCacheStorageModule],
  controllers: [SearchModelsController],
  providers: [SearchModelsService],
  exports: [SearchModelsService],
})
export class SearchModelsModule {}
