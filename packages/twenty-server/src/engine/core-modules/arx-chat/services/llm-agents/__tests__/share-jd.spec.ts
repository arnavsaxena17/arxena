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

const fetchJdAttachmentByProjectId = jest.fn();

jest.mock(
  'src/engine/core-modules/arx-chat/utils/attachment-processes',
  () => ({
    AttachmentProcessingService: jest.fn().mockImplementation(() => ({
      fetchJdAttachmentByProjectId,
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
    fetchJdAttachmentByProjectId.mockReset();
  });

  it('should report failure instead of claiming the JD was shared when the project has no attachment', async () => {
    fetchJdAttachmentByProjectId.mockResolvedValue(undefined);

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
    fetchJdAttachmentByProjectId.mockResolvedValue({ node: attachment });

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

describe('AttachmentProcessingService.fetchJdAttachmentByProjectId', () => {
  const { AttachmentProcessingService } = jest.requireActual<
    typeof import('src/engine/core-modules/arx-chat/utils/attachment-processes')
  >('src/engine/core-modules/arx-chat/utils/attachment-processes');
  const fetchJd = async (...names: string[]) => {
    const edges = names.map((name) => ({ node: { name } }));
    const service = new AttachmentProcessingService({
      executeGraphQL: async () => ({ data: { data: { attachments: { edges } } } }),
    } as never);

    return (await service.fetchJdAttachmentByProjectId('project-1', 'token-1'))
      ?.node.name;
  };

  it.each(['JD - Engineer.pdf', 'engineer_jd_v2.docx', 'Job Description.pdf'])(
    'should pick %s over a newer offer letter',
    async (jd) => {
      expect(await fetchJd('Offer Letter - Someone.pdf', jd)).toBe(jd);
    },
  );

  it('should return nothing when no file is named as a JD', async () => {
    expect(await fetchJd('Offer Letter - Someone.pdf')).toBeUndefined();
  });
});
