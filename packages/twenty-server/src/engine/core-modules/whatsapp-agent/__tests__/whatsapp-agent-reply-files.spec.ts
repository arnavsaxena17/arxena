import { WhatsappAgentService } from 'src/engine/core-modules/whatsapp-agent/whatsapp-agent.service';

// Screenshots the computer tool took used to stay in the Ask AI thread. These
// tests pin that they are sent to the recruiter on WhatsApp after the text.
describe('WhatsappAgentService.deliverReply files', () => {
  const workspaceId = 'workspace-id';

  const buildService = ({
    fileContent,
    sendMedia,
  }: {
    fileContent: { buffer: Buffer; mimeType: string } | null;
    sendMedia: jest.Mock;
  }) => {
    const whatsappCloudSenderService = {
      sendText: jest
        .fn()
        .mockResolvedValue([
          { text: 'Here is the page.', messageId: 'wamid.text' },
        ]),
      sendMedia,
    };
    const agentMessageLogService = {
      log: jest.fn().mockResolvedValue('log-1'),
      hasRecentOutboundText: jest.fn().mockResolvedValue(false),
    };
    const fileService = {
      getFileContentById: jest.fn().mockResolvedValue(fileContent),
    };

    const service = new WhatsappAgentService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        buildWorkspaceURL: jest.fn(
          ({ pathname }: { pathname: string }) =>
            new URL(pathname, 'https://app.arxena.com'),
        ),
      } as never,
      whatsappCloudSenderService as never,
      {} as never,
      agentMessageLogService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      fileService as never,
    ) as never as {
      deliverReply: (args: Record<string, unknown>) => Promise<void>;
    };

    return { service, whatsappCloudSenderService, agentMessageLogService };
  };

  const target = {
    to: '919999999999',
    workspace: { id: workspaceId },
    recruiterId: 'recruiter-id',
    project: null,
    threadId: 'thread-id',
    replyToMessageId: 'wamid-1',
    routedBy: 'desk' as const,
  };

  it('sends the text and then each screenshot as an image', async () => {
    const sendMedia = jest.fn().mockResolvedValue({ messageId: 'wamid.image' });
    const { service, whatsappCloudSenderService, agentMessageLogService } =
      buildService({
        fileContent: { buffer: Buffer.from('png'), mimeType: 'image/png' },
        sendMedia,
      });

    await service.deliverReply({
      ...target,
      text: 'Here is the page.',
      files: [
        {
          fileId: 'file-1',
          filename: 'screen-1.png',
          mimeType: 'image/png',
        },
      ],
    });

    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      'Here is the page.',
    );
    expect(sendMedia).toHaveBeenCalledWith({
      to: '919999999999',
      kind: 'image',
      buffer: Buffer.from('png'),
      filename: 'screen-1.png',
      mimeType: 'image/png',
    });
    expect(agentMessageLogService.log).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '[image: screen-1.png]',
        externalMessageId: 'wamid.image',
      }),
    );
  });

  it('links a project reply to the project record page', async () => {
    const { service, whatsappCloudSenderService } = buildService({
      fileContent: null,
      sendMedia: jest.fn(),
    });

    await service.deliverReply({
      ...target,
      project: { id: 'p1', label: 'CEO' },
      text: 'Posted.',
    });

    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledWith(
      '919999999999',
      '[CEO] Posted.\n\nOpen in Arxena → https://app.arxena.com/object/project/p1',
    );
  });

  it('sends only the screenshot when the reply has no text', async () => {
    const sendMedia = jest.fn().mockResolvedValue({ messageId: 'wamid.image' });
    const { service, whatsappCloudSenderService } = buildService({
      fileContent: { buffer: Buffer.from('png'), mimeType: 'image/png' },
      sendMedia,
    });

    await service.deliverReply({
      ...target,
      text: '',
      files: [
        {
          fileId: 'file-1',
          filename: 'screen-1.png',
          mimeType: 'image/png',
        },
      ],
    });

    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
    expect(sendMedia).toHaveBeenCalledTimes(1);
  });

  it('does not resend the same text on the same thread', async () => {
    const sendMedia = jest.fn();
    const { service, whatsappCloudSenderService, agentMessageLogService } =
      buildService({
        fileContent: null,
        sendMedia,
      });
    agentMessageLogService.hasRecentOutboundText.mockResolvedValue(true);

    await service.deliverReply({ ...target, text: 'Here is the page.' });

    expect(whatsappCloudSenderService.sendText).not.toHaveBeenCalled();
  });

  it('skips a screenshot whose bytes cannot be loaded', async () => {
    const sendMedia = jest.fn();
    const { service, whatsappCloudSenderService } = buildService({
      fileContent: null,
      sendMedia,
    });

    await service.deliverReply({
      ...target,
      text: 'Here is the page.',
      files: [
        {
          fileId: 'file-1',
          filename: 'screen-1.png',
          mimeType: 'image/png',
        },
      ],
    });

    expect(whatsappCloudSenderService.sendText).toHaveBeenCalledTimes(1);
    expect(sendMedia).not.toHaveBeenCalled();
  });

  it('does not resend a screenshot already sent on the same thread', async () => {
    const sendMedia = jest.fn();
    const { service, agentMessageLogService } = buildService({
      fileContent: { buffer: Buffer.from('png'), mimeType: 'image/png' },
      sendMedia,
    });
    agentMessageLogService.hasRecentOutboundText.mockImplementation(
      async ({ text }: { text: string }) => text === '[image: screen-1.png]',
    );

    await service.deliverReply({
      ...target,
      text: 'Here is the page.',
      files: [
        {
          fileId: 'file-1',
          filename: 'screen-1.png',
          mimeType: 'image/png',
        },
      ],
    });

    expect(sendMedia).not.toHaveBeenCalled();
  });

  it('sends the same screenshot only once when it appears twice in one reply', async () => {
    const sendMedia = jest.fn().mockResolvedValue({ messageId: 'wamid.image' });
    const { service } = buildService({
      fileContent: { buffer: Buffer.from('png'), mimeType: 'image/png' },
      sendMedia,
    });

    await service.deliverReply({
      ...target,
      text: 'Here is the page.',
      files: [
        { fileId: 'file-1', filename: 'screen-1.png', mimeType: 'image/png' },
        { fileId: 'file-1', filename: 'screen-1.png', mimeType: 'image/png' },
      ],
    });

    expect(sendMedia).toHaveBeenCalledTimes(1);
  });
});
