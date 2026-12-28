import { Injectable } from '@nestjs/common';

import { FileFolder } from 'twenty-shared/types';
import { graphQltoUpdateOneCandidate, UpdateOneProject } from 'twenty-shared';

import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { extractOutreachSenderCollateralText } from 'src/engine/core-modules/outreach-command/utils/extract-outreach-sender-collateral-text.util';
import { FindRecordsService } from 'src/engine/core-modules/record-crud/services/find-records.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';

export type DocumentTarget = {
  candidateId?: string;
  projectId?: string;
  clientContactId?: string;
  personId?: string;
};

export type TaggedDocument = {
  attachmentId: string;
  fileId: string;
  name: string;
};

// Every document the recruiter agent creates or shares is stored as an
// attachment row tagged to the candidate, project and/or client contact, so it
// can be retrieved later. Sending is always delegated to the lane that owns
// the conversation: the recruiter agent never writes to a candidate or client
// transcript itself.
@Injectable()
export class DocumentSharingService {
  constructor(
    private readonly fileService: FileService,
    private readonly staticGraphQLService: StaticGraphQLService,
    private readonly recruiterApiTokenService: RecruiterApiTokenService,
    private readonly candidateLaneService: CandidateLaneService,
    private readonly clientOutboundService: ClientOutboundService,
    private readonly findRecordsService: FindRecordsService,
  ) {}

  private async getToken(workspaceId: string, userId?: string | null) {
    return this.recruiterApiTokenService.getToken({ workspaceId, userId });
  }

  async tagDocument({
    workspaceId,
    userId,
    fileId,
    name,
    fileCategory,
    target,
  }: {
    workspaceId: string;
    userId?: string | null;
    fileId: string;
    name?: string;
    fileCategory?: string;
    target: DocumentTarget;
  }): Promise<TaggedDocument | null> {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      return null;
    }

    const file = await this.fileService.getFileContentById({
      fileId,
      workspaceId,
      fileFolder: FileFolder.AgentChat,
    });

    if (!file) {
      return null;
    }

    const fileName = name?.trim() || `document-${fileId}`;
    const created = await new AttachmentProcessingService(
      this.staticGraphQLService,
    ).createAttachmentFromBuffer(
      {
        buffer: file.buffer,
        name: fileName,
        fileCategory: fileCategory ?? 'TEXT_DOCUMENT',
        targetCandidateId: target.candidateId,
        targetProjectId: target.projectId,
        targetClientContactId: target.clientContactId,
        targetPersonId: target.personId,
      },
      apiToken,
    );

    if (!created) {
      return null;
    }

    return { attachmentId: created.id, fileId, name: created.name };
  }

  async listDocuments({
    workspaceId,
    userId,
    target,
  }: {
    workspaceId: string;
    userId?: string | null;
    target: DocumentTarget;
  }) {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      return [];
    }

    return new AttachmentProcessingService(
      this.staticGraphQLService,
    ).fetchAttachmentsByTarget(
      {
        targetCandidateId: target.candidateId,
        targetProjectId: target.projectId,
        targetClientContactId: target.clientContactId,
      },
      apiToken,
    );
  }

  // The candidate lane is the only writer to the candidate's channel: the
  // recruiter agent queues a lane turn that tells the lane to send the
  // document with its send_document tool.
  async sendDocumentToCandidate({
    workspaceId,
    userId,
    candidateId,
    attachmentId,
    name,
    caption,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    attachmentId?: string;
    name?: string;
    caption?: string;
  }): Promise<{ turnId: string }> {
    const reference = attachmentId
      ? `attachmentId ${attachmentId}`
      : `the document named "${name ?? 'document'}"`;
    const captionLine = caption?.trim()
      ? ` Send it with the caption: "${caption.trim()}".`
      : '';

    return this.candidateLaneService.messageCandidateChat({
      workspaceId,
      userId,
      candidateId,
      instruction: `Send the candidate the document (${reference}) using the send_document tool.${captionLine}`,
    });
  }

  // The client lane is the only writer to the client's WhatsApp: the recruiter
  // agent asks the client lane to send the file.
  async sendDocumentToClient({
    workspaceId,
    projectId,
    clientContactId,
    attachmentId,
    fileId,
    fileName,
    caption,
  }: {
    workspaceId: string;
    projectId: string | null;
    clientContactId: string;
    attachmentId?: string;
    fileId?: string;
    fileName?: string;
    caption?: string;
  }) {
    let resolvedFileId = fileId;

    if (!resolvedFileId && attachmentId) {
      const apiToken = await this.getToken(workspaceId);
      const attachments = apiToken
        ? await new AttachmentProcessingService(
            this.staticGraphQLService,
          ).fetchAttachmentsByTarget(
            { targetClientContactId: clientContactId },
            apiToken,
          )
        : [];
      const match = attachments.find((item) => item.id === attachmentId);
      resolvedFileId = match?.file?.[0]?.fileId ?? undefined;
    }

    if (!resolvedFileId) {
      return { sent: false as const, reason: 'Document file not found' };
    }

    return this.clientOutboundService.sendClientFile({
      workspaceId,
      projectId,
      clientContactId,
      fileId: resolvedFileId,
      fileName,
      caption,
    });
  }

  async readAttachmentText({
    workspaceId,
    fileId,
    fileName,
    authContext,
    rolePermissionConfig,
  }: {
    fileId: string;
    fileName?: string;
  } & Pick<
    ToolProviderContext,
    'workspaceId' | 'authContext' | 'rolePermissionConfig'
  >): Promise<{ text: string; fileName: string } | null> {
    let file = await this.fileService.getFileContentById({
      fileId,
      workspaceId,
      fileFolder: FileFolder.AgentChat,
    });
    let attachmentLabel: string | undefined;

    if (!file && authContext?.workspace.id === workspaceId) {
      const attachments = await this.findRecordsService.execute({
        authContext,
        rolePermissionConfig,
        objectName: 'attachment',
        filter: { file: { like: `%${fileId}%` } },
        select: ['file'],
        shouldBuildEffectiveSelectFields: true,
      });
      const entry = attachments.result?.records
        .flatMap(({ file }) =>
          Array.isArray(file)
            ? (file as Array<{ fileId?: string; label?: string }>)
            : [],
        )
        .find((entry) => entry?.fileId === fileId);

      if (entry) {
        attachmentLabel = entry.label;
        file = await this.fileService.getFileContentById({
          fileId,
          workspaceId,
          fileFolder: FileFolder.FilesField,
        });
      }
    }

    if (!file) {
      return null;
    }

    const name =
      attachmentLabel?.trim() || fileName?.trim() || `attachment-${fileId}`;
    const text = await extractOutreachSenderCollateralText({
      fileName: name,
      fileBuffer: file.buffer,
    });

    return { text, fileName: name };
  }

  async closePosition({
    workspaceId,
    userId,
    projectId,
    outcome,
  }: {
    workspaceId: string;
    userId?: string | null;
    projectId: string;
    outcome: 'FILLED' | 'CLOSED';
  }): Promise<boolean> {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      return false;
    }

    const response = await this.staticGraphQLService.executeGraphQL(
      UpdateOneProject,
      {
        idToUpdate: projectId,
        input: { isActive: false, projectStatus: outcome },
      },
      apiToken,
    );

    return Boolean(response?.data?.data?.updateProject);
  }

  async recordCandidateStage({
    workspaceId,
    userId,
    candidateId,
    stage,
    data,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    stage: 'screening' | 'interview' | 'offer' | 'joining';
    data: Record<string, unknown>;
  }): Promise<boolean> {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      return false;
    }

    const response = await this.staticGraphQLService.executeGraphQL(
      graphQltoUpdateOneCandidate,
      { idToUpdate: candidateId, input: { [stage]: data } },
      apiToken,
    );

    return Boolean(response?.data?.data?.updateCandidate);
  }
}
