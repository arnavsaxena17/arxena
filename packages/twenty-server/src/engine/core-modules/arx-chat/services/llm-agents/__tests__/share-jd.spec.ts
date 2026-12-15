import { ToolCallsProcessing } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calls-processing';

const sendJDViaWhatsapp = jest.fn();

jest.mock(
  'src/engine/core-modules/arx-chat/services/messaging-controls',
  () => ({
    MessagingControls: jest.fn().mockImplementation(() => ({
      sendJDViaWhatsapp,
    })),
  }),
);

const fetchAllAttachmentsByProjectId = jest.fn();

jest.mock(
  'src/engine/core-modules/arx-chat/utils/attachment-processes',
  () => ({
    AttachmentProcessingService: jest.fn().mockImplementation(() => ({
      fetchAllAttachmentsByProjectId,
    })),
  }),
);

describe('ToolCallsProcessing.shareJDtoCandidate', () => {
  const candidate = { id: 'candidate-1' } as never;
  const project = { id: 'project-1' } as never;
  const chatControl = { chatControlType: 'startChat' } as never;

  const buildProcessing = () =>
    new ToolCallsProcessing({} as never, {} as never);

  beforeEach(() => {
    sendJDViaWhatsapp.mockReset();
    fetchAllAttachmentsByProjectId.mockReset();
  });

  it('should report failure instead of claiming the JD was shared when the project has no attachment', async () => {
    fetchAllAttachmentsByProjectId.mockResolvedValue(undefined);

    const result = await buildProcessing().shareJDtoCandidate(
      candidate,
      project,
      chatControl,
      'token-1',
    );

    expect(sendJDViaWhatsapp).not.toHaveBeenCalled();
    expect(result).toContain('Could not share the JD');
  });

  it('should send the project attachment and report success', async () => {
    const attachment = { id: 'attachment-1', name: 'JD.pdf' };
    fetchAllAttachmentsByProjectId.mockResolvedValue({ node: attachment });

    const result = await buildProcessing().shareJDtoCandidate(
      candidate,
      project,
      chatControl,
      'token-1',
    );

    expect(sendJDViaWhatsapp).toHaveBeenCalledWith(
      candidate,
      project,
      attachment,
      chatControl,
      'token-1',
    );
    expect(result).toBe('Shared the JD with the candidate.');
  });
});
