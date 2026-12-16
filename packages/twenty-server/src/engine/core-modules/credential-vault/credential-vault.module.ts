import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CredentialVaultPublicController } from 'src/engine/core-modules/credential-vault/controllers/credential-vault-public.controller';
import { EventLogEmitterModule } from 'src/engine/core-modules/event-logs/emit/event-log-emitter.module';
import { CredentialVaultEntryEntity } from 'src/engine/core-modules/credential-vault/entities/credential-vault-entry.entity';
import { CredentialVaultRequestEntity } from 'src/engine/core-modules/credential-vault/entities/credential-vault-request.entity';
import { CredentialVaultResolver } from 'src/engine/core-modules/credential-vault/resolvers/credential-vault.resolver';
import { CredentialVaultRequestService } from 'src/engine/core-modules/credential-vault/services/credential-vault-request.service';
import { CredentialVaultService } from 'src/engine/core-modules/credential-vault/services/credential-vault.service';
import { PublicTokenLinkModule } from 'src/engine/core-modules/public-token-link/public-token-link.module';
import { SecretEncryptionModule } from 'src/engine/core-modules/secret-encryption/secret-encryption.module';
import { TwentyConfigModule } from 'src/engine/core-modules/twenty-config/twenty-config.module';
import { PermissionsModule } from 'src/engine/metadata-modules/permissions/permissions.module';
import { provideWorkspaceScopedRepository } from 'src/engine/twenty-orm/workspace-scoped-repository/provide-workspace-scoped-repository';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      CredentialVaultEntryEntity,
      CredentialVaultRequestEntity,
    ]),
    SecretEncryptionModule,
    PublicTokenLinkModule,
    TwentyConfigModule,
    PermissionsModule,
    EventLogEmitterModule,
  ],
  controllers: [CredentialVaultPublicController],
  providers: [
    CredentialVaultService,
    CredentialVaultRequestService,
    CredentialVaultResolver,
    provideWorkspaceScopedRepository(CredentialVaultEntryEntity),
    provideWorkspaceScopedRepository(CredentialVaultRequestEntity),
  ],
  exports: [CredentialVaultService, CredentialVaultRequestService],
})
export class CredentialVaultModule {}
