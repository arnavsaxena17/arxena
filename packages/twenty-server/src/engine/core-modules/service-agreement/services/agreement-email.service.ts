import { Injectable } from '@nestjs/common';

import { z } from 'zod';

import { getChatSimulationRecorder } from 'src/engine/core-modules/arx-chat/utils/chat-simulation-recorder.util';
import { isChatSimulationEnabled } from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { isChatKilled } from 'src/engine/core-modules/arx-chat/utils/chat-kill-switch.util';
import { FileEmailAttachmentService } from 'src/engine/core-modules/file/file-email-attachment/services/file-email-attachment.service';
import { type AgreementContext } from 'src/engine/core-modules/service-agreement/types/service-agreement.type';
import { SendEmailTool } from 'src/engine/core-modules/tool/tools/email-tool/send-email-tool';

const escapeHtml = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const toHtml = (text: string): string =>
  text
    .trim()
    .split(/\n{2,}/)
    .map(
      (paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');

// Emails the agreement from the recruiter's own mailbox. The calling agent
// writes the subject and the text.
@Injectable()
export class AgreementEmailService {
  constructor(
    private readonly sendEmailTool: SendEmailTool,
    private readonly fileEmailAttachmentService: FileEmailAttachmentService,
  ) {}

  async send({
    workspaceId,
    context,
    to,
    subject,
    body,
    file,
  }: {
    workspaceId: string;
    context: AgreementContext;
    to: string;
    subject: string;
    body: string;
    file: { buffer: Buffer; filename: string; mimeType: string };
  }): Promise<void> {
    if (!context.mailboxId && !isChatSimulationEnabled()) {
      throw new Error('the recruiter has no connected mailbox to send from');
    }

    if (!z.email().safeParse(to).success) {
      throw new Error(`"${to}" is not a valid email address`);
    }

    if (isChatKilled('outbound') || isChatKilled('agent')) {
      throw new Error('sending is switched off');
    }

    if (isChatSimulationEnabled()) {
      await getChatSimulationRecorder()?.recordEmail({
        token: '',
        workspaceId,
        to,
        subject,
        body,
        attachments: [file.filename],
      });

      return;
    }

    const stored = await this.fileEmailAttachmentService.uploadFile({
      file: file.buffer,
      filename: file.filename,
      workspaceId,
    });

    try {
      const output = await this.sendEmailTool.execute(
        {
          recipients: { to, cc: '', bcc: '' },
          subject,
          body: toHtml(body),
          connectedAccountId: context.mailboxId ?? undefined,
          files: [
            {
              id: stored.id,
              name: file.filename,
              size: file.buffer.length,
              type: file.mimeType,
              createdAt: new Date().toISOString(),
            },
          ],
        },
        { workspaceId },
      );

      if (!output.success) {
        throw new Error(output.error ?? output.message);
      }
    } finally {
      // Only needed for the send; the agreement itself is kept on the client
      await this.fileEmailAttachmentService.deleteFiles({
        fileIds: [stored.id],
        workspaceId,
      });
    }
  }
}
