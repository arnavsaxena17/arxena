import { Module } from '@nestjs/common';

import { CredentialVaultModule } from 'src/engine/core-modules/credential-vault/credential-vault.module';
import { NaukriMfaController } from 'src/engine/core-modules/naukri-mfa/controllers/naukri-mfa.controller';
import { NaukriAccountService } from 'src/engine/core-modules/naukri-mfa/services/naukri-account.service';
import { NaukriMfaService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa.service';
import { NaukriMfaSessionService } from 'src/engine/core-modules/naukri-mfa/services/naukri-mfa-session.service';
import { PublicTokenLinkModule } from 'src/engine/core-modules/public-token-link/public-token-link.module';

@Module({
  imports: [PublicTokenLinkModule, CredentialVaultModule],
  controllers: [NaukriMfaController],
  providers: [NaukriMfaSessionService, NaukriMfaService, NaukriAccountService],
  exports: [NaukriMfaSessionService, NaukriMfaService, NaukriAccountService],
})
export class NaukriMfaModule {}
