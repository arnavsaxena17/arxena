import { Module } from '@nestjs/common';

import { ComputerSessionCleanupCronCommand } from 'src/engine/core-modules/computer/crons/commands/computer-session-cleanup.cron.command';
import { ComputerSessionCleanupCronJob } from 'src/engine/core-modules/computer/crons/jobs/computer-session-cleanup.cron.job';

@Module({
  providers: [ComputerSessionCleanupCronJob, ComputerSessionCleanupCronCommand],
  exports: [ComputerSessionCleanupCronCommand],
})
export class ComputerSessionCleanupModule {}
