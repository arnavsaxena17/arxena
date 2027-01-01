import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { FileFolder } from 'twenty-shared/types';
import { graphQltoUpdateOneCandidate, UpdateOneProject } from 'twenty-shared';

import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { CandidateService } from 'src/engine/core-modules/candidate-sourcing/services/candidate.service';
import { ClientOutboundService } from 'src/engine/core-modules/client-agent/services/client-outbound.service';
import { FileService } from 'src/engine/core-modules/file/services/file.service';
import { extractFileInfoOrThrow } from 'src/engine/core-modules/file/utils/extract-file-info-or-throw.utils';
import { getCvFileExtension } from 'src/engine/core-modules/file/utils/get-cv-file-extension.util';
import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';
import { CandidateLaneService } from 'src/engine/core-modules/recruiter-agent/services/candidate-lane.service';
import { extractOutreachSenderCollateralText } from 'src/engine/core-modules/outreach-command/utils/extract-outreach-sender-collateral-text.util';
import { FindRecordsService } from 'src/engine/core-modules/record-crud/services/find-records.service';
import { UpdateRecordService } from 'src/engine/core-modules/record-crud/services/update-record.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';

// Enough for the contact details at the top of a CV
const CV_TEXT_PREVIEW_CHARS = 3_000;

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
    private readonly candidateService: CandidateService,
    private readonly updateRecordService: UpdateRecordService,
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
    authContext,
    rolePermissionConfig,
  }: {
    userId?: string | null;
    fileId: string;
    name?: string;
    fileCategory?: string;
    target: DocumentTarget;
  } & Pick<
    ToolProviderContext,
    'workspaceId' | 'authContext' | 'rolePermissionConfig'
  >): Promise<TaggedDocument | null> {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      return null;
    }

    const { file, label } = await this.readSharedFile({
      workspaceId,
      fileId,
      authContext,
      rolePermissionConfig,
    });

    if (!file) {
      return null;
    }

    const fileName = name?.trim() || label?.trim() || `document-${fileId}`;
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

  async saveCandidateCv({
    workspaceId,
    userId,
    candidateId,
    fileId,
    phone,
    email,
    authContext,
    rolePermissionConfig,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    fileId: string;
    phone?: string;
    email?: string;
    authContext?: ToolProviderContext['authContext'];
    rolePermissionConfig?: ToolProviderContext['rolePermissionConfig'];
  }) {
    const apiToken = await this.getToken(workspaceId, userId);

    if (!apiToken) {
      throw new Error('No access to this workspace');
    }

    const file = await this.fileService.getFileContentById({
      fileId,
      workspaceId,
      fileFolder: FileFolder.AgentChat,
    });

    if (!file) {
      throw new Error('File not found: pass the fileId that computer returned');
    }

    // No extension in the name, so the type comes from the bytes alone
    const { mimeType } = await extractFileInfoOrThrow({
      file: file.buffer,
      filename: 'cv',
    });
    const extension = getCvFileExtension(mimeType);

    if (!extension) {
      throw new Error(
        'This is not a real PDF or Word file. Download the original CV from the site',
      );
    }

    const candidate = await this.candidateService.getCandidateDetails(
      candidateId,
      apiToken,
    );

    if (!candidate) {
      throw new Error('Candidate not found');
    }

    const candidateName =
      String(candidate.name ?? '')
        .replace(/[/\\\0]/g, ' ')
        .trim() || 'Candidate';
    const directory = await mkdtemp(join(tmpdir(), 'candidate-cv-'));

    try {
      const filePath = join(directory, `${candidateName} - CV${extension}`);

      await writeFile(filePath, file.buffer, { mode: 0o600 });

      const saved = await this.candidateService.createCvAttachment(
        filePath,
        candidateId,
        '',
        apiToken,
        candidate.peopleId ?? undefined,
      );

      if (!saved) {
        throw new Error('This CV is still being saved by another request');
      }

      const stored = await this.fileService.getFileContentById({
        fileId: saved.fileId,
        workspaceId,
        fileFolder: FileFolder.FilesField,
      });

      if (!stored?.buffer.equals(file.buffer)) {
        throw new Error('The saved CV does not match the downloaded file');
      }

      const cvText = await extractOutreachSenderCollateralText({
        fileName: saved.name,
        fileBuffer: file.buffer,
      }).catch(() => '');

      const savedContacts: string[] = [];
      const missingContacts: string[] = [];
      const contactErrors: string[] = [];

      // One update each, so an email another person already has does not cost
      // the phone
      for (const contact of [
        {
          label: 'phone',
          current: candidate.people?.phones?.primaryPhoneNumber,
          given: phone,
          update: { phones: { primaryPhoneNumber: phone } },
        },
        {
          label: 'email',
          current: candidate.people?.emails?.primaryEmail,
          given: email,
          update: { emails: { primaryEmail: email } },
        },
      ]) {
        if (contact.current) {
          continue;
        }

        if (!contact.given) {
          missingContacts.push(contact.label);
          continue;
        }

        const updated =
          authContext && rolePermissionConfig && candidate.peopleId
            ? await this.updateRecordService.execute({
                objectName: 'person',
                objectRecordId: candidate.peopleId,
                objectRecord: contact.update,
                authContext,
                rolePermissionConfig,
                slimResponse: true,
              })
            : { success: false, error: 'no linked Person could be updated' };

        if (updated.success) {
          savedContacts.push(contact.label);
        } else {
          missingContacts.push(contact.label);
          contactErrors.push(
            `${contact.label} not saved: ${updated.error ?? 'update failed'}`,
          );
        }
      }

      return {
        ...saved,
        personId: candidate.peopleId ?? null,
        savedContacts,
        missingContacts,
        contactErrors,
        crm: {
          name: candidate.name,
          emails: candidate.people?.emails ?? null,
          phones: candidate.people?.phones ?? null,
        },
        cvText: cvText.slice(0, CV_TEXT_PREVIEW_CHARS),
      };
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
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

  // A chat upload, or a file saved on a record the caller may read, such as a
  // candidate's CV
  private async readSharedFile({
    workspaceId,
    fileId,
    authContext,
    rolePermissionConfig,
  }: { fileId: string } & Pick<
    ToolProviderContext,
    'workspaceId' | 'authContext' | 'rolePermissionConfig'
  >) {
    let file = await this.fileService.getFileContentById({
      fileId,
      workspaceId,
      fileFolder: FileFolder.AgentChat,
    });
    let label: string | undefined;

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
        label = entry.label;
        file = await this.fileService.getFileContentById({
          fileId,
          workspaceId,
          fileFolder: FileFolder.FilesField,
        });
      }
    }

    return { file, label };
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
    const { file, label } = await this.readSharedFile({
      workspaceId,
      fileId,
      authContext,
      rolePermissionConfig,
    });

    if (!file) {
      return null;
    }

    const name = label?.trim() || fileName?.trim() || `attachment-${fileId}`;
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
