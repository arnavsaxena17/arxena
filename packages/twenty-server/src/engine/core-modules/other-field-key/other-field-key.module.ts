import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { OtherFieldKeyEntity } from 'src/engine/core-modules/other-field-key/other-field-key.entity';
import { OtherFieldKeyModelMatcherService } from 'src/engine/core-modules/other-field-key/services/other-field-key-model-matcher.service';
import { OtherFieldKeyRegistryService } from 'src/engine/core-modules/other-field-key/services/other-field-key-registry.service';
import { provideWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/provide-workspace-scoped-repository';

@Module({
  imports: [TypeOrmModule.forFeature([OtherFieldKeyEntity]), MeteredLlmModule],
  providers: [
    provideWorkspaceScopedRepository(OtherFieldKeyEntity),
    OtherFieldKeyRegistryService,
    OtherFieldKeyModelMatcherService,
  ],
  exports: [OtherFieldKeyRegistryService],
})
export class OtherFieldKeyModule {}
