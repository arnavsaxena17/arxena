import { Module } from '@nestjs/common';

import { PublicTokenLinkService } from 'src/engine/core-modules/public-token-link/services/public-token-link.service';

@Module({
  providers: [PublicTokenLinkService],
  exports: [PublicTokenLinkService],
})
export class PublicTokenLinkModule {}
