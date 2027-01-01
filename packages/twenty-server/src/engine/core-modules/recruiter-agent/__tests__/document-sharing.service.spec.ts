import { basename } from 'path';

import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';
import { DocumentSharingService } from 'src/engine/core-modules/recruiter-agent/services/document-sharing.service';

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const CANDIDATE_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_CONTACT_ID = '33333333-3333-4333-8333-333333333333';

const buildService = () => {
  const fileService = {
    getFileContentById: jest.fn().mockResolvedValue({
      buffer: Buffer.from('pdf'),
      mimeType: 'application/pdf',
    }),
  };
  const staticGraphQLService = {
    executeGraphQL: jest.fn().mockResolvedValue({
      data: {
        data: {
          updateCandidate: { id: CANDIDATE_ID },
          updateProject: { id: '44444444-4444-4444-8444-444444444444' },
        },
      },
    }),
  };
  const recruiterApiTokenService = {
    getToken: jest.fn().mockResolvedValue('token'),
  };
  const candidateLaneService = {
    messageCandidateChat: jest.fn().mockResolvedValue({ turnId: 'turn-1' }),
  };
  const clientOutboundService = {
    sendClientFile: jest.fn().mockResolvedValue({ sent: true, threadId: 't' }),
  };
  const findRecordsService = { execute: jest.fn() };
  const updateRecordService = {
    execute: jest.fn().mockResolvedValue({ success: true }),
  };
  const candidateService = {
    getCandidateDetails: jest.fn().mockResolvedValue({
      id: CANDIDATE_ID,
      name: 'Jane Doe',
      peopleId: 'person-1',
      people: { emails: { primaryEmail: 'jane@example.com' } },
    }),
    createCvAttachment: jest.fn(async (filePath: string) => ({
      attachmentId: 'att-1',
      fileId: 'saved-1',
      name: basename(filePath),
      alreadySaved: false,
    })),
  };

  return {
    service: new DocumentSharingService(
      fileService as never,
      staticGraphQLService as never,
      recruiterApiTokenService as never,
      candidateLaneService as never,
      clientOutboundService as never,
      findRecordsService as never,
      candidateService as never,
      updateRecordService as never,
    ),
    staticGraphQLService,
    candidateLaneService,
    clientOutboundService,
    fileService,
    findRecordsService,
    candidateService,
    updateRecordService,
  };
};

describe('DocumentSharingService', () => {
  it('delegates sending a document to the candidate lane instead of messaging directly', async () => {
    const { service, candidateLaneService } = buildService();

    const result = await service.sendDocumentToCandidate({
      workspaceId: WORKSPACE_ID,
      candidateId: CANDIDATE_ID,
      attachmentId: 'att-1',
      caption: 'Please sign',
    });

    expect(result).toEqual({ turnId: 'turn-1' });
    expect(candidateLaneService.messageCandidateChat).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        candidateId: CANDIDATE_ID,
        instruction: expect.stringContaining('send_document'),
      }),
    );
  });

  it('delegates sending a document to the client lane', async () => {
    const { service, clientOutboundService } = buildService();

    const result = await service.sendDocumentToClient({
      workspaceId: WORKSPACE_ID,
      projectId: null,
      clientContactId: CLIENT_CONTACT_ID,
      fileId: 'file-1',
      caption: 'JD',
    });

    expect(result).toEqual({ sent: true, threadId: 't' });
    expect(clientOutboundService.sendClientFile).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        clientContactId: CLIENT_CONTACT_ID,
        fileId: 'file-1',
      }),
    );
  });

  it('should share a CV saved on a candidate only when the caller can read it', async () => {
    const { service, fileService, findRecordsService } = buildService();
    const tag = () =>
      service.tagDocument({
        workspaceId: WORKSPACE_ID,
        fileId: 'cv-1',
        target: { clientContactId: CLIENT_CONTACT_ID },
        authContext: { workspace: { id: WORKSPACE_ID } } as never,
        rolePermissionConfig: {} as never,
      });

    fileService.getFileContentById.mockImplementation(
      async ({ fileFolder }: { fileFolder: string }) =>
        fileFolder === 'files-field'
          ? { buffer: Buffer.from('pdf'), mimeType: 'application/pdf' }
          : null,
    );
    const createAttachment = jest
      .spyOn(
        AttachmentProcessingService.prototype,
        'createAttachmentFromBuffer',
      )
      .mockResolvedValue({ id: 'att-1', name: 'Jane CV.pdf' } as never);

    findRecordsService.execute.mockResolvedValue({ result: { records: [] } });
    await expect(tag()).resolves.toBeNull();
    expect(createAttachment).not.toHaveBeenCalled();

    findRecordsService.execute.mockResolvedValue({
      result: {
        records: [{ file: [{ fileId: 'cv-1', label: 'Jane CV.pdf' }] }],
      },
    });
    await expect(tag()).resolves.toMatchObject({ fileId: 'cv-1' });
  });

  it('records candidate stage data through the candidate update mutation', async () => {
    const { service } = buildService();

    const ok = await service.recordCandidateStage({
      workspaceId: WORKSPACE_ID,
      candidateId: CANDIDATE_ID,
      stage: 'offer',
      data: { joiningDate: '2026-01-01' },
    });

    expect(ok).toBe(true);
  });

  it('closes a position and records whether it was filled', async () => {
    const { service, staticGraphQLService } = buildService();

    const ok = await service.closePosition({
      workspaceId: WORKSPACE_ID,
      projectId: '44444444-4444-4444-8444-444444444444',
      outcome: 'FILLED',
    });

    expect(ok).toBe(true);
    expect(staticGraphQLService.executeGraphQL).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        input: { isActive: false, projectStatus: 'FILLED' },
      }),
      expect.anything(),
    );
  });

  it('saves a downloaded CV under its real type on the candidate and person', async () => {
    const { service, fileService, candidateService } = buildService();
    const buffer = Buffer.from('{\\rtf1\\ansi Work experience}');

    fileService.getFileContentById.mockResolvedValue({
      buffer,
      mimeType: 'application/octet-stream',
    });

    const result = await service.saveCandidateCv({
      workspaceId: WORKSPACE_ID,
      candidateId: CANDIDATE_ID,
      fileId: 'file-1',
    });

    expect(candidateService.createCvAttachment).toHaveBeenCalledWith(
      expect.stringMatching(/\/Jane Doe - CV\.doc$/),
      CANDIDATE_ID,
      '',
      'token',
      'person-1',
    );
    expect(result).toMatchObject({
      attachmentId: 'att-1',
      personId: 'person-1',
      missingContacts: ['phone'],
      crm: { emails: { primaryEmail: 'jane@example.com' } },
    });
  });

  it('fills a missing phone with the CV and keeps the email already there', async () => {
    const { service, fileService, updateRecordService } = buildService();

    fileService.getFileContentById.mockResolvedValue({
      buffer: Buffer.from('{\\rtf1\\ansi Work experience}'),
      mimeType: 'application/octet-stream',
    });

    const input = {
      workspaceId: WORKSPACE_ID,
      candidateId: CANDIDATE_ID,
      fileId: 'file-1',
      phone: '+919800000000',
      email: 'other@example.com',
      authContext: {} as never,
      rolePermissionConfig: { unionOf: ['role'] },
    };

    await expect(service.saveCandidateCv(input)).resolves.toMatchObject({
      savedContacts: ['phone'],
      missingContacts: [],
    });
    expect(updateRecordService.execute).toHaveBeenCalledTimes(1);
    expect(updateRecordService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        objectName: 'person',
        objectRecordId: 'person-1',
        objectRecord: { phones: { primaryPhoneNumber: '+919800000000' } },
      }),
    );

    updateRecordService.execute.mockResolvedValue({
      success: false,
      error: 'duplicate',
    });

    await expect(service.saveCandidateCv(input)).resolves.toMatchObject({
      attachmentId: 'att-1',
      missingContacts: ['phone'],
      contactErrors: ['phone not saved: duplicate'],
    });
  });

  it('refuses a web page passed as a CV', async () => {
    const { service, fileService, candidateService } = buildService();

    fileService.getFileContentById.mockResolvedValue({
      buffer: Buffer.from('<html><body>Copied profile</body></html>'),
      mimeType: 'application/msword',
    });

    await expect(
      service.saveCandidateCv({
        workspaceId: WORKSPACE_ID,
        candidateId: CANDIDATE_ID,
        fileId: 'file-1',
      }),
    ).rejects.toThrow('not a real PDF or Word file');
    expect(candidateService.createCvAttachment).not.toHaveBeenCalled();
  });

  it('extracts the text of an attachment', async () => {
    const { service } = buildService();

    const result = await service.readAttachmentText({
      workspaceId: WORKSPACE_ID,
      fileId: 'file-1',
      fileName: 'JD.txt',
      rolePermissionConfig: { unionOf: ['role'] },
    });

    expect(result).toEqual({ text: 'pdf', fileName: 'JD.txt' });
  });

  it('reads a CRM file only when its Attachment is accessible to the caller', async () => {
    const { service, fileService, findRecordsService } = buildService();
    const authContext = { workspace: { id: WORKSPACE_ID } } as never;
    const rolePermissionConfig = { unionOf: ['role'] };
    const input = {
      workspaceId: WORKSPACE_ID,
      fileId: 'file-1',
      authContext,
      rolePermissionConfig,
    };

    fileService.getFileContentById.mockResolvedValueOnce(null);
    findRecordsService.execute.mockResolvedValueOnce({
      success: true,
      result: { records: [{ file: [{ fileId: 'file-1', label: 'CV.txt' }] }] },
    });

    await expect(service.readAttachmentText(input)).resolves.toEqual({
      text: 'pdf',
      fileName: 'CV.txt',
    });
    expect(findRecordsService.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        authContext,
        rolePermissionConfig,
        objectName: 'attachment',
      }),
    );
    expect(fileService.getFileContentById).toHaveBeenLastCalledWith({
      workspaceId: WORKSPACE_ID,
      fileId: 'file-1',
      fileFolder: FileFolder.FilesField,
    });

    fileService.getFileContentById.mockClear().mockResolvedValueOnce(null);
    findRecordsService.execute.mockResolvedValueOnce({
      success: true,
      result: { records: [{ file: [{ fileId: 'file-10', label: 'CV.txt' }] }] },
    });

    await expect(service.readAttachmentText(input)).resolves.toBeNull();
    expect(fileService.getFileContentById).toHaveBeenCalledTimes(1);
  });
});
import { FileFolder } from 'twenty-shared/types';
