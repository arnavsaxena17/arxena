import { Module } from '@nestjs/common';

import { TokenModule } from 'src/engine/core-modules/auth/token/token.module';
import { WorkspaceCacheStorageModule } from 'src/engine/workspace-cache-storage/workspace-cache-storage.module';

import { UnipileAttachmentController } from './controllers/unipile-attachment.controller';
import { UnipileAttachmentStorageService } from './services/unipile-attachment-storage.service';

@Module({
  imports: [TokenModule, WorkspaceCacheStorageModule],
  controllers: [UnipileAttachmentController],
  providers: [UnipileAttachmentStorageService],
  exports: [UnipileAttachmentStorageService],
})
export class UnipileAttachmentModule {}
