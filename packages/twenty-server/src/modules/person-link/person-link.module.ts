import { Module } from '@nestjs/common';

import { ActorModule } from 'src/engine/core-modules/actor/actor.module';
import { CacheLockModule } from 'src/engine/core-modules/cache-lock/cache-lock.module';
import { RepairPersonLinksCommand } from 'src/modules/person-link/commands/repair-person-links.command';
import { PersonLinkService } from 'src/modules/person-link/services/person-link.service';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

@Module({
  imports: [ActorModule, CacheLockModule],
  providers: [
    PersonResolverService,
    PersonLinkService,
    RepairPersonLinksCommand,
  ],
  exports: [PersonResolverService, PersonLinkService],
})
export class PersonLinkModule {}
