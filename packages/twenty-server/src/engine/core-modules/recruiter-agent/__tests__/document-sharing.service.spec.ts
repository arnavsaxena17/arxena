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

  return {
    service: new DocumentSharingService(
      fileService as never,
      staticGraphQLService as never,
      recruiterApiTokenService as never,
      candidateLaneService as never,
      clientOutboundService as never,
    ),
    staticGraphQLService,
    candidateLaneService,
    clientOutboundService,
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

  it('extracts the text of an attachment', async () => {
    const { service } = buildService();

    const result = await service.readAttachmentText({
      workspaceId: WORKSPACE_ID,
      fileId: 'file-1',
      fileName: 'JD.txt',
    });

    expect(result).toEqual({ text: 'pdf', fileName: 'JD.txt' });
  });
});
