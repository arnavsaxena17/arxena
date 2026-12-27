import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// A recruiter sending a PDF used to get "I can only read text messages for
// now". These tests pin that the file is downloaded, stored as an AgentChat
// file and handed to the turn as a file attachment, so the model can read it
// and a tool can act on it by fileId.
describe('WhatsappAgentService inbound attachments', () => {
  const workspaceId = 'workspace-id';
  const userWorkspaceId = 'user-workspace-id';
  const threadId = 'thread-id';

  const buildService = ({
    mediaService,
    streamAgentChat,
  }: {
    mediaService: Record<string, jest.Mock>;
    streamAgentChat: jest.Mock;
  }) => {
    const agentMessageLogService = {
      existsByExternalMessageId: jest.fn().mockResolvedValue(false),
      findRecruiterWorkspaceMemberId: jest.fn().mockResolvedValue('rec-1'),
      log: jest.fn().mockResolvedValue('log-1'),
    };
    const whatsappAgentRouterService = {
      route: jest.fn().mockResolvedValue({
        threadId,
        project: null,
        routedBy: 'desk',
      }),
      resolveCommandThread: jest.fn(),
    };
    const whatsappCloudSenderService = {
      sendText: jest.fn().mockResolvedValue([]),
    };
    const userWorkspaceRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappStatus: 'ACTIVE',
        whatsappPhoneE164: '+918411937769',
      }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const workspaceRepository = {
      findOne: jest.fn().mockResolvedValue({
        id: workspaceId,
        smartModel: 'gpt-5',
      }),
    };

    const service = new WhatsappAgentService(
      { streamAgentChat } as never,
      {} as never,
      {
        resolveAvailableModelId: jest.fn((modelId: string) => modelId),
      } as never,
      { assertHasAvailableCreditsOrThrow: jest.fn() } as never,
      {} as never,
      whatsappCloudSenderService as never,
      mediaService as never,
      agentMessageLogService as never,
      whatsappAgentRouterService as never,
      {} as never,
      userWorkspaceRepository as never,
      workspaceRepository as never,
      {} as never,
      {} as never,
    ) as never as {
      handleInbound: (value: { messages: unknown[] }) => Promise<void>;
      waitForReply: jest.Mock;
      deliverReply: jest.Mock;
      getPendingQuestion: jest.Mock;
      getPendingProposal: jest.Mock;
      getPendingFormToolCallId: jest.Mock;
    };

    service.waitForReply = jest
      .fn()
      .mockResolvedValue({ kind: 'reply', text: 'Attached it.' });
    service.deliverReply = jest.fn().mockResolvedValue(undefined);
    service.getPendingQuestion = jest.fn().mockResolvedValue(null);
    service.getPendingProposal = jest.fn().mockResolvedValue(null);
    service.getPendingFormToolCallId = jest.fn().mockResolvedValue(null);

    return {
      service,
      agentMessageLogService,
      whatsappCloudSenderService,
      whatsappAgentRouterService,
    };
  };

  const documentMessage = {
    id: 'wamid.1',
    from: '918411937769',
    type: 'document',
    document: {
      id: '1135690179465351',
      mime_type: 'application/pdf',
      filename: 'JD - Group HR Head - Surat.pdf',
      caption: 'Can you attach this JD to the project?',
    },
  };

  it('should pass the stored file to the turn instead of refusing it', async () => {
    const mediaService = {
      downloadMedia: jest.fn().mockResolvedValue({
        buffer: Buffer.from('pdf'),
        mimeType: 'application/pdf',
      }),
      storeAsAgentChatFile: jest.fn().mockResolvedValue({
        id: 'file-1',
        filename: 'JD - Group HR Head - Surat.pdf',
      }),
      transcribeAudio: jest.fn(),
    };
    const streamAgentChat = jest.fn().mockResolvedValue({
      queued: false,
      streamId: 'stream-1',
      messageId: 'message-1',
      turnId: null,
    });

    const { service, whatsappCloudSenderService } = buildService({
      mediaService,
      streamAgentChat,
    });

    await service.handleInbound({ messages: [documentMessage] });

    expect(streamAgentChat).toHaveBeenCalledWith(
      expect.objectContaining({
        threadId,
        fileAttachments: [
          { id: 'file-1', filename: 'JD - Group HR Head - Surat.pdf' },
        ],
      }),
    );

    const sentText = streamAgentChat.mock.calls[0][0].text as string;

    expect(sentText).toContain('Can you attach this JD to the project?');
    expect(sentText).toContain('fileId=file-1');
    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.stringContaining('I can only read text messages'),
    );
  });

  it.each(['yes', 'no', 'Ask him for Tuesday instead'])(
    'should leave the reply "%s" to a pending proposal to the agent',
    async (body) => {
      const streamAgentChat = jest.fn().mockResolvedValue({
        queued: false,
        streamId: 'stream-1',
        messageId: 'message-1',
        turnId: null,
      });
      const skipPendingToolCall = jest.fn().mockResolvedValue(undefined);
      const { service } = buildService({ mediaService: {}, streamAgentChat });

      Object.assign(service, { agentChatService: { skipPendingToolCall } });
      service.getPendingProposal.mockResolvedValue({
        toolCallId: 'call-1',
        proposal: { summary: 'Start a candidate chat with Rohit Ner.' },
      });

      await service.handleInbound({
        messages: [
          {
            id: 'wamid.2',
            from: '918411937769',
            type: 'text',
            text: { body },
          },
        ],
      });

      expect(skipPendingToolCall).toHaveBeenCalledWith(
        expect.objectContaining({ threadId, toolCallId: 'call-1' }),
      );
      expect(streamAgentChat).toHaveBeenCalledWith(
        expect.objectContaining({
          text: expect.stringContaining(body),
        }),
      );
      expect(service.deliverReply).toHaveBeenCalledTimes(1);
      expect(service.deliverReply).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Attached it.' }),
      );
    },
  );

  it('should turn a voice note into its transcript', async () => {
    const mediaService = {
      downloadMedia: jest.fn().mockResolvedValue({
        buffer: Buffer.from('ogg'),
        mimeType: 'audio/ogg',
      }),
      storeAsAgentChatFile: jest
        .fn()
        .mockResolvedValue({ id: 'file-2', filename: 'voice-note-1.ogg' }),
      transcribeAudio: jest
        .fn()
        .mockResolvedValue('attach this JD to the project'),
    };
    const streamAgentChat = jest.fn().mockResolvedValue({
      queued: false,
      streamId: 'stream-1',
      messageId: 'message-1',
      turnId: null,
    });

    const { service } = buildService({ mediaService, streamAgentChat });

    await service.handleInbound({
      messages: [
        {
          id: 'wamid.2',
          from: '918411937769',
          type: 'audio',
          audio: { id: 'audio-1', mime_type: 'audio/ogg', voice: true },
        },
      ],
    });

    expect(mediaService.transcribeAudio).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId, userWorkspaceId }),
    );
    expect(streamAgentChat.mock.calls[0][0].text).toBe(
      'attach this JD to the project',
    );
  });

  it('should apologise once when the file cannot be downloaded', async () => {
    const mediaService = {
      downloadMedia: jest.fn().mockResolvedValue(null),
      storeAsAgentChatFile: jest.fn(),
      transcribeAudio: jest.fn(),
    };
    const streamAgentChat = jest.fn();

    const { service, whatsappCloudSenderService } = buildService({
      mediaService,
      streamAgentChat,
    });

    await service.handleInbound({ messages: [documentMessage] });

    expect(streamAgentChat).not.toHaveBeenCalled();
    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '918411937769',
      expect.stringContaining("couldn't open that file"),
    );
  });
});
