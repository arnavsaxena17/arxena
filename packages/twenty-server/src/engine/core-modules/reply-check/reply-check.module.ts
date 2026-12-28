import { Module } from '@nestjs/common';

import { MeteredLlmModule } from 'src/engine/core-modules/metered-llm/metered-llm.module';
import { ReplyCheckService } from 'src/engine/core-modules/reply-check/reply-check.service';

// AiDecisionsModule is global
@Module({
  imports: [MeteredLlmModule],
  providers: [ReplyCheckService],
  exports: [ReplyCheckService],
})
export class ReplyCheckModule {}
