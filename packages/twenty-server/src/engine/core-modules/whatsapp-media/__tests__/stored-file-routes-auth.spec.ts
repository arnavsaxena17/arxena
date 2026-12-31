import { GUARDS_METADATA } from '@nestjs/common/constants';

import { type Response } from 'express';

import { VisitorCompanyResolutionController } from 'src/engine/core-modules/geo/visitor-company-resolution.controller';
import { UnipileAttachmentController } from 'src/engine/core-modules/unipile-attachments/controllers/unipile-attachment.controller';
import { type UnipileAttachmentStorageService } from 'src/engine/core-modules/unipile-attachments/services/unipile-attachment-storage.service';
import { WhatsappMediaController } from 'src/engine/core-modules/whatsapp-media/controllers/whatsapp-media.controller';
import { type WhatsappMediaStorageService } from 'src/engine/core-modules/whatsapp-media/services/whatsapp-media-storage.service';
import { type WorkspaceEntity } from 'src/engine/core-modules/workspace/workspace.entity';
import { AdminPanelGuard } from 'src/engine/guards/admin-panel-guard';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { WebSocketController } from 'src/modules/websocket/websocket.controller';

const workspace = { id: 'workspace-a' } as WorkspaceEntity;
const response = { setHeader: jest.fn() } as unknown as Response;

describe('previously public routes', () => {
  it.each([
    WhatsappMediaController,
    UnipileAttachmentController,
    VisitorCompanyResolutionController,
    WebSocketController,
  ])('should require a login on %p', (controller) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, controller)).toContain(
      JwtAuthGuard,
    );
  });

  it('should require an admin to send websocket messages', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, WebSocketController)).toContain(
      AdminPanelGuard,
    );
  });

  it('should hide WhatsApp media of another workspace', async () => {
    const storage = { mediaExists: jest.fn() };
    const controller = new WhatsappMediaController(
      storage as unknown as WhatsappMediaStorageService,
    );

    await expect(
      controller.getMedia(
        'workspace-b',
        'candidate',
        'images',
        'a.jpg',
        response,
        workspace,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(storage.mediaExists).not.toHaveBeenCalled();
  });

  it('should hide Unipile attachments of another workspace', async () => {
    const storage = { attachmentExists: jest.fn() };
    const controller = new UnipileAttachmentController(
      storage as unknown as UnipileAttachmentStorageService,
    );

    await expect(
      controller.getAttachment(
        'workspace-b',
        'sender',
        'a.jpg',
        response,
        workspace,
      ),
    ).rejects.toMatchObject({ status: 404 });
    expect(storage.attachmentExists).not.toHaveBeenCalled();
  });
});
