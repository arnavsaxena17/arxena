import { Process } from 'src/engine/core-modules/message-queue/decorators/process.decorator';
import { Processor } from 'src/engine/core-modules/message-queue/decorators/processor.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import {
  SOURCING_ENRICH_PASSES_JOB_NAME,
  type SourcingEnrichPassesJobData,
} from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.constants';
import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';

@Processor(MessageQueue.contactEnrichmentQueue)
export class SourcingEnrichPassesJob {
  constructor(
    private readonly sourcingEnrichPassesService: SourcingEnrichPassesService,
  ) {}

  @Process(SOURCING_ENRICH_PASSES_JOB_NAME)
  async handle(data: SourcingEnrichPassesJobData): Promise<void> {
    await this.sourcingEnrichPassesService.run(data);
  }
}
