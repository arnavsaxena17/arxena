import {
  Controller,
  HttpException,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { FileFolder } from 'twenty-shared/types';

import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { AgentMessageLogService } from 'src/engine/core-modules/whatsapp-agent/agent-message-log.service';
import { WhatsappCloudSenderService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-cloud-sender.service';
import { JwtAuthGuard } from 'src/engine/guards/jwt-auth.guard';
import { NoPermissionGuard } from 'src/engine/guards/no-permission.guard';
import { WorkspaceAuthGuard } from 'src/engine/guards/workspace-auth.guard';

const IMAGE_MIME_PREFIX = 'image/';

type SendFileRequest = {
  body?: { fileId?: string; caption?: string; to?: string; filename?: string };
  workspaceId?: string;
  userWorkspaceId?: string;
};

const extensionForMimeType = (mimeType: string): string => {
  const subtype = mimeType.split('/')[1]?.split(';')[0]?.trim();

  return isNonEmptyString(subtype) ? subtype.replace(/[^a-z0-9]/gi, '') : 'bin';
};

// Lets the agent hand a file back to the recruiter on WhatsApp. The file is
// read from the AgentChat folder, which is where both Ask AI uploads and
// inbound WhatsApp media land.
@Controller('whatsapp-agent')
export class WhatsappAgentController {
  constructor(
    private readonly fileService: FileService,
    private readonly whatsappCloudSenderService: WhatsappCloudSenderService,
    private readonly agentMessageLogService: AgentMessageLogService,
  ) {}

  @Post('send-file')
  @UseGuards(JwtAuthGuard, WorkspaceAuthGuard, NoPermissionGuard)
  async sendFile(@Req() request: SendFileRequest) {
    try {
      const { fileId, caption, to, filename } = request.body ?? {};

      if (!isNonEmptyString(fileId)) {
        throw new HttpException('Missing fileId', HttpStatus.BAD_REQUEST);
      }

      const workspaceId = request.workspaceId;
      const userWorkspaceId = request.userWorkspaceId;

      if (!isNonEmptyString(workspaceId)) {
        throw new HttpException(
          'A workspace-scoped token is required',
          HttpStatus.UNAUTHORIZED,
        );
      }

      const recipient = await this.resolveRecipient({ to, userWorkspaceId });

      if (!recipient) {
        throw new HttpException(
          'No reachable WhatsApp number for this recruiter',
          HttpStatus.BAD_REQUEST,
        );
      }

      const file = await this.fileService.getFileContentById({
        fileId,
        workspaceId,
        fileFolder: FileFolder.AgentChat,
      });

      if (!file) {
        throw new HttpException('File not found', HttpStatus.NOT_FOUND);
      }

      const resolvedFilename = isNonEmptyString(filename)
        ? filename
        : `file-${fileId}.${extensionForMimeType(file.mimeType)}`;
      const kind = file.mimeType.startsWith(IMAGE_MIME_PREFIX)
        ? 'image'
        : 'document';

      const sent = await this.whatsappCloudSenderService.sendMedia({
        to: recipient,
        kind,
        buffer: file.buffer,
        filename: resolvedFilename,
        mimeType: file.mimeType,
        caption: isNonEmptyString(caption) ? caption : undefined,
      });

      if (!sent) {
        throw new HttpException(
          'WhatsApp rejected the file',
          HttpStatus.BAD_GATEWAY,
        );
      }

      const recruiterId = await this.resolveRecruiterId({
        workspaceId,
        userWorkspaceId,
      });

      await this.agentMessageLogService.log({
        workspaceId,
        direction: 'out',
        recruiterId,
        projectId: null,
        phoneFrom: this.whatsappCloudSenderService.getAgentPhoneNumberId(),
        phoneTo: `+${recipient.replace(/\D/g, '')}`,
        text: isNonEmptyString(caption)
          ? caption
          : `[file: ${resolvedFilename}]`,
        externalMessageId: sent.messageId,
        messageObj: {
          threadId: null,
          replyToMessageId: null,
          routedBy: 'agent',
        },
      });

      return { success: true, messageId: sent.messageId };
    } catch (error) {
      throw new HttpException(
        error.message || 'Failed to send the file',
        error.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  // An explicit number wins; otherwise the file goes to the recruiter who is
  // talking to the agent, which is the only number the 24h window covers.
  private async resolveRecipient({
    to,
    userWorkspaceId,
  }: {
    to?: string;
    userWorkspaceId?: string;
  }): Promise<string | null> {
    if (isNonEmptyString(to)) {
      return to.replace(/\D/g, '');
    }

    if (!isNonEmptyString(userWorkspaceId)) {
      return null;
    }

    const userWorkspace =
      await this.agentMessageLogService.findUserWorkspace(userWorkspaceId);

    if (
      !userWorkspace?.whatsappPhoneE164 ||
      userWorkspace.whatsappStatus === 'PAUSED' ||
      userWorkspace.whatsappStatus === 'BLOCKED'
    ) {
      return null;
    }

    return userWorkspace.whatsappPhoneE164.replace(/\D/g, '');
  }

  private async resolveRecruiterId({
    workspaceId,
    userWorkspaceId,
  }: {
    workspaceId: string;
    userWorkspaceId?: string;
  }): Promise<string | null> {
    if (!isNonEmptyString(userWorkspaceId)) {
      return null;
    }

    const userWorkspace =
      await this.agentMessageLogService.findUserWorkspace(userWorkspaceId);

    if (!isNonEmptyString(userWorkspace?.userId)) {
      return null;
    }

    return this.agentMessageLogService.findRecruiterWorkspaceMemberId(
      workspaceId,
      userWorkspace.userId,
    );
  }
}
