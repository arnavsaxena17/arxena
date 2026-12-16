import { Module } from '@nestjs/common';

import { NaukriMfaController } from 'src/engine/core-modules/naukri-mfa/controllers/naukri-mfa.controller';
import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import { PublicTokenLinkModule } from 'src/engine/core-modules/public-token-link/public-token-link.module';

@Module({
  imports: [PublicTokenLinkModule],
  controllers: [NaukriMfaController],
  providers: [NaukriMfaSessionService, NaukriMfaService],
  exports: [NaukriMfaSessionService, NaukriMfaService],
})
export class NaukriMfaModule {}
