import { Module } from '@nestjs/common';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

import { WhatsappMediaController } from './controllers/whatsapp-media.controller';
import { WhatsappMediaStorageService } from './services/whatsapp-media-storage.service';

@Module({
  imports: [TokenModule, WorkspaceCacheStorageModule],
  controllers: [WhatsappMediaController],
  providers: [WhatsappMediaStorageService],
  exports: [WhatsappMediaStorageService],
})
export class WhatsappMediaModule {}
