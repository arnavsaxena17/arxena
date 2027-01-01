import fs from 'fs';
import os from 'os';
import path from 'path';

import { Injectable } from '@nestjs/common';

import axios from 'axios';
import FormData from 'form-data';
import {
  ATTACHMENT_FILE_FIELD_UNIVERSAL_IDENTIFIER,
  findManyAttachmentsQuery,
  getAttachmentDownloadUrl,
  getAttachmentTargetFieldIdName,
  graphQLtoCreateOneAttachmentFromFilePath,
} from 'twenty-shared';

import { StaticGraphQLService } from 'src/engine/core-modules/graphql/static-graphql.service';

// Resumes are usually named after the person, so rule out what is clearly not one.
// A bare "JD" stays in: it can be the candidate's initials.
export const canBeResumeFileName = (name?: string | null): boolean =>
  !/letter|(job|role|position)[\s_-]*(description|spec)/i.test(name ?? '');

type AttachmentFileInput = {
  fileId: string;
  label: string;
};

type CreateAttachmentInput = {
  name: string;
  file: AttachmentFileInput[];
  fileCategory?: string;
  targetCandidateId?: string;
  targetProjectId?: string;
  targetClientContactId?: string;
  targetPersonId?: string;
  targetCompanyId?: string;
  targetCvSentId?: string;
  targetChatMessageId?: string;
  videoInterviewResponseId?: string;
  // Legacy aliases — remapped to target*Id before create
  cvSentId?: string;
  externalMessageId?: string;
  candidateId?: string;
  projectId?: string;
  personId?: string;
  companyId?: string;
  fullPath?: string;
};

const UPDATE_ATTACHMENT_MUTATION = `
  mutation UpdateOneAttachment($idToUpdate: UUID!, $input: AttachmentUpdateInput!) {
    updateAttachment(id: $idToUpdate, data: $input) {
      id
      name
    }
  }
`;

type UploadedAttachmentFile = {
  fileId: string;
  url: string;
  label: string;
};

const UPLOAD_FILES_FIELD_BY_UNIVERSAL_IDENTIFIER_MUTATION = `
  mutation UploadFilesFieldFileByUniversalIdentifier(
    $file: Upload!
    $fieldMetadataUniversalIdentifier: String!
  ) {
    uploadFilesFieldFileByUniversalIdentifier(
      file: $file
      fieldMetadataUniversalIdentifier: $fieldMetadataUniversalIdentifier
    ) {
      id
      path
      size
      createdAt
      url
    }
  }
`;

const remapLegacyAttachmentInput = (
  input: CreateAttachmentInput,
): CreateAttachmentInput => {
  const {
    candidateId,
    projectId,
    personId,
    companyId,
    cvSentId,
    externalMessageId,
    fullPath: _fullPath,
    ...rest
  } = input;

  return {
    ...rest,
    ...(candidateId && !rest.targetCandidateId
      ? { targetCandidateId: candidateId }
      : {}),
    ...(projectId && !rest.targetProjectId
      ? { targetProjectId: projectId }
      : {}),
    ...(personId && !rest.targetPersonId ? { targetPersonId: personId } : {}),
    ...(companyId && !rest.targetCompanyId
      ? { targetCompanyId: companyId }
      : {}),
    // Morph join columns use target{Object}Id; remap legacy short FK names
    ...(externalMessageId && !rest.targetChatMessageId
      ? { targetChatMessageId: externalMessageId }
      : {}),
    // cvSent morph may be absent on some workspaces — keep as targetCvSentId when present
    ...(cvSentId && !rest.targetCvSentId
      ? { targetCvSentId: cvSentId }
      : {}),
  };
};

// Provided by Nest in candidate-sourcing and google-drive modules: without
// @Injectable the StaticGraphQLService dependency arrives undefined
@Injectable()
export class AttachmentProcessingService {
  constructor(private readonly staticGraphQLService: StaticGraphQLService) {}

  async uploadAttachmentFile(
    filePath: string,
    apiToken: string,
    label?: string,
  ): Promise<UploadedAttachmentFile | undefined> {
    const fileName = label ?? filePath.split('/').pop() ?? 'attachment';
    const data = new FormData();

    data.append(
      'operations',
      JSON.stringify({
        operationName: 'UploadFilesFieldFileByUniversalIdentifier',
        variables: {
          file: null,
          fieldMetadataUniversalIdentifier:
            ATTACHMENT_FILE_FIELD_UNIVERSAL_IDENTIFIER,
        },
        query: UPLOAD_FILES_FIELD_BY_UNIVERSAL_IDENTIFIER_MUTATION,
      }),
    );
    data.append(
      'map',
      JSON.stringify({ '1': ['variables.file'] }),
    );
    data.append('1', fs.createReadStream(filePath), { filename: fileName });

    try {
      const response = await axios.request({
        method: 'post',
        maxBodyLength: Infinity,
        url: `${process.env.SERVER_BASE_URL}/metadata`,
        headers: {
          authorization: `Bearer ${apiToken}`,
          accept: '*/*',
          ...data.getHeaders(),
        },
        data,
      });

      const uploaded =
        response.data?.data?.uploadFilesFieldFileByUniversalIdentifier;

      if (!uploaded?.id) {
        console.log(
          'uploadAttachmentFile: unexpected response',
          response.data,
        );

        return undefined;
      }

      return {
        fileId: uploaded.id,
        url: uploaded.url,
        label: fileName,
      };
    } catch (error) {
      console.log('uploadAttachmentFile error', error);

      return undefined;
    }
  }

  // Legacy name — prefer uploadAttachmentFile
  async uploadAttachmentToTwenty(filePath: string, apiToken: string) {
    const uploaded = await this.uploadAttachmentFile(filePath, apiToken);

    if (!uploaded) {
      return undefined;
    }

    // Shape compatible with callers that read data.uploadFile as a path/url
    return {
      data: {
        uploadFile: uploaded.url,
        uploadedFile: uploaded,
      },
    };
  }

  async createAttachmentFromUploadedFile(
    documentObj: { input: CreateAttachmentInput },
    apiToken: string,
  ) {
    const input = remapLegacyAttachmentInput(documentObj.input);

    if (!input.file?.length) {
      throw new Error(
        'createAttachmentFromUploadedFile requires file: [{ fileId, label }]',
      );
    }

    return this.staticGraphQLService.executeGraphQL(
      graphQLtoCreateOneAttachmentFromFilePath,
      { input },
      apiToken,
    );
  }

  // Legacy name — remaps short FKs / fullPath-era inputs when possible
  async createOneAttachmentFromFilePath(
    documentObj: {
      input: CreateAttachmentInput & {
        responseId?: string;
      };
    },
    apiToken: string,
  ) {
    const { responseId, ...rest } = documentObj.input;
    const input = remapLegacyAttachmentInput({
      ...rest,
      ...(responseId ? { videoInterviewResponseId: responseId } : {}),
    });

    // Legacy callers only had fullPath — cannot create FILES attachment without fileId
    if (!input.file?.length) {
      console.error(
        'createOneAttachmentFromFilePath: missing file[]; migrate caller to uploadAttachmentFile first',
        { name: input.name, fullPath: documentObj.input.fullPath },
      );
      throw new Error(
        'Attachment create requires file: [{ fileId, label }]. Use uploadAttachmentFile first.',
      );
    }

    return this.createAttachmentFromUploadedFile({ input }, apiToken);
  }

  // Stores a file buffer as an attachment row tagged to a candidate, project
  // and/or client contact, so it can be retrieved later for review.
  async createAttachmentFromBuffer(
    {
      buffer,
      name,
      fileCategory,
      targetCandidateId,
      targetProjectId,
      targetClientContactId,
      targetPersonId,
    }: {
      buffer: Buffer;
      name: string;
      fileCategory?: string;
      targetCandidateId?: string;
      targetProjectId?: string;
      targetClientContactId?: string;
      targetPersonId?: string;
    },
    apiToken: string,
  ): Promise<{ id: string; name: string; fileId: string } | null> {
    const safeName = name.replace(/[^\w.-]/g, '_') || 'attachment';
    const tempPath = path.join(
      os.tmpdir(),
      `attachment-${Date.now()}-${safeName}`,
    );

    try {
      await fs.promises.writeFile(tempPath, buffer);

      const uploaded = await this.uploadAttachmentFile(
        tempPath,
        apiToken,
        name,
      );

      if (!uploaded?.fileId) {
        return null;
      }

      const response = await this.createAttachmentFromUploadedFile(
        {
          input: {
            name,
            file: [{ fileId: uploaded.fileId, label: name }],
            fileCategory: fileCategory ?? 'OTHER',
            ...(targetCandidateId ? { targetCandidateId } : {}),
            ...(targetProjectId ? { targetProjectId } : {}),
            ...(targetClientContactId ? { targetClientContactId } : {}),
            ...(targetPersonId ? { targetPersonId } : {}),
          },
        },
        apiToken,
      );

      const created = response?.data?.data?.createAttachment;

      if (!created?.id) {
        return null;
      }

      return { id: created.id, name: created.name ?? name, fileId: uploaded.fileId };
    } catch (error) {
      console.log('createAttachmentFromBuffer error', error);

      return null;
    } finally {
      await fs.promises.unlink(tempPath).catch(() => undefined);
    }
  }

  async updateAttachment(
    attachmentId: string,
    input: { name?: string; targetPersonId?: string },
    apiToken: string,
  ): Promise<boolean> {
    const response = await this.staticGraphQLService.executeGraphQL(
      UPDATE_ATTACHMENT_MUTATION,
      { idToUpdate: attachmentId, input },
      apiToken,
    );

    return Boolean(response?.data?.data?.updateAttachment?.id);
  }

  // Attachments tagged to a candidate, project or client contact, newest first.
  async fetchAttachmentsByTarget(
    {
      targetCandidateId,
      targetProjectId,
      targetClientContactId,
    }: {
      targetCandidateId?: string;
      targetProjectId?: string;
      targetClientContactId?: string;
    },
    apiToken: string,
  ): Promise<
    Array<{
      id: string;
      name: string;
      fileCategory?: string | null;
      file?: Array<{ fileId?: string; label?: string; url?: string | null } | null> | null;
      fullPath?: string | null;
      targetCandidateId?: string | null;
      targetProjectId?: string | null;
      targetClientContactId?: string | null;
      createdAt?: string | null;
    }>
  > {
    const filter: Record<string, unknown> = {};

    if (targetCandidateId) {
      filter[getAttachmentTargetFieldIdName('candidate')] = {
        eq: targetCandidateId,
      };
    }

    if (targetProjectId) {
      filter[getAttachmentTargetFieldIdName('project')] = {
        eq: targetProjectId,
      };
    }

    if (targetClientContactId) {
      filter[getAttachmentTargetFieldIdName('clientContact')] = {
        eq: targetClientContactId,
      };
    }

    if (Object.keys(filter).length === 0) {
      return [];
    }

    try {
      const response = await this.staticGraphQLService.executeGraphQL(
        findManyAttachmentsQuery,
        {
          filter,
          orderBy: { createdAt: 'DescNullsFirst' },
          limit: 50,
        },
        apiToken,
      );

      const edges = response?.data?.data?.attachments?.edges ?? [];

      return edges
        .map((edge: { node?: Record<string, unknown> }) => edge?.node)
        .filter(Boolean);
    } catch (error) {
      console.log('fetchAttachmentsByTarget error', error);

      return [];
    }
  }

  async fetchJdAttachmentByProjectId(projectId: string, apiToken: string) {
    try {
      const targetProjectFieldIdName = getAttachmentTargetFieldIdName('project');
      const response = await this.staticGraphQLService.executeGraphQL(
        findManyAttachmentsQuery,
        {
          filter: { [targetProjectFieldIdName]: { eq: projectId } },
          orderBy: { createdAt: 'DescNullsFirst' },
        },
        apiToken,
      );

      // Offer letters are project attachments too, so never guess: a file that
      // is not named as a JD could be another candidate's document
      return response?.data?.data?.attachments?.edges?.find(
        (edge: { node?: { name?: string | null } }) =>
          /(^|[^a-z])jd([^a-z]|$)|(job|role|position)[\s_-]*(description|spec)/i.test(
            edge?.node?.name ?? '',
          ),
      );
    } catch (error) {
      console.log(error);
    }
  }

  getDownloadUrl(attachment: {
    file?: Array<{ url?: string | null } | null> | null;
    fullPath?: string | null;
  }): string | null {
    return getAttachmentDownloadUrl(attachment);
  }
}
