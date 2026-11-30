import { Global, Module } from '@nestjs/common';

import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

@Global()
@Module({
  providers: [DecisionsService],
  exports: [DecisionsService],
})
export class AiDecisionsModule {}
