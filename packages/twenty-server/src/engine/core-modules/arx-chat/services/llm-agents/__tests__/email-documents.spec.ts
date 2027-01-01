import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { ToolCallsProcessing } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calls-processing';
import { WorkspaceMemberArxService } from 'src/engine/core-modules/arx-chat/services/workspace-member-arx.service';
import { AttachmentProcessingService } from 'src/engine/core-modules/arx-chat/utils/attachment-processes';

jest.mock(
  'src/engine/core-modules/arx-chat/services/messaging-controls',
  () => ({ MessagingControls: jest.fn() }),
);

describe('ToolCallingAgents email', () => {
  const project = { id: 'project-1', name: 'Plant Head' } as never;
  const sendEmail = jest.fn();
  const getLatestFilesFromSender = jest.fn();
  const executeGraphQL = jest.fn();

  const buildCandidate = (primaryEmail = '') =>
    ({
      id: 'candidate-1',
      name: 'Asha Rao',
      peopleId: 'person-1',
      people: { emails: { primaryEmail } },
    }) as never;

  const tools = () =>
    new ToolCallingAgents(
      {
        getWorkspaceIdFromToken: async () => 'workspace-1',
        getDataSourceSchema: () => 'workspace_1',
        executeWorkspaceRawQuery: async () => [
          { primary: 'old@work.example', additional: ['older@work.example'] },
        ],
      } as never,
      { executeGraphQL } as never,
      undefined,
      { sendEmail, getLatestFilesFromSender } as never,
    );

  const shareJd = (inputs: object, candidate: never) =>
    tools().shareJD(inputs, candidate, project, {} as never, 'token-1');

  const saveCv = (candidate: never) =>
    tools().saveCv({ byEmail: true }, candidate, project, 'token-1');

  beforeEach(() => {
    jest.clearAllMocks();
    sendEmail.mockResolvedValue(undefined);
    executeGraphQL.mockResolvedValue({
      data: { data: { updatePerson: { id: 'person-1' } } },
    });
    jest
      .spyOn(WorkspaceMemberArxService.prototype, 'getByProject')
      .mockResolvedValue({
        name: { firstName: 'Ravi', lastName: 'Shah' },
        userEmail: 'ravi@agency.example',
      } as never);
    jest
      .spyOn(
        AttachmentProcessingService.prototype,
        'fetchJdAttachmentByProjectId',
      )
      .mockResolvedValue({
        node: { name: 'JD.pdf', file: [{ url: 'http://files/jd' }] },
      });
  });

  afterEach(() => jest.restoreAllMocks());

  it('should save an address given in the chat and email the JD there', async () => {
    const result = await shareJd(
      { byEmail: true, email: 'Asha@Home.example' },
      buildCandidate('old@work.example'),
    );

    expect(executeGraphQL.mock.calls[0][1].input.emails).toEqual({
      primaryEmail: 'asha@home.example',
      additionalEmails: ['older@work.example', 'old@work.example'],
    });
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        sendEmailTo: 'asha@home.example',
        attachments: [{ filename: 'JD.pdf', path: 'http://files/jd' }],
      }),
      'token-1',
    );
    expect(result).toContain('asha@home.example');
  });

  it.each(['', 'asha@home.example\nBcc: x@evil.example'])(
    'should ask for an address instead of emailing "%s"',
    async (email) => {
      expect(await shareJd({ byEmail: true, email }, buildCandidate())).toMatch(
        /^Not sent/,
      );
      expect(sendEmail).not.toHaveBeenCalled();
    },
  );

  it('should not say the JD was sent when the email failed', async () => {
    sendEmail.mockRejectedValue(new Error('no mailbox'));

    expect(
      await shareJd({ byEmail: true }, buildCandidate('asha@home.example')),
    ).toMatch(/^Could not share the JD/);
  });

  it('should file what they emailed and save it as the CV', async () => {
    const buffer = Buffer.from('cv');

    getLatestFilesFromSender.mockResolvedValue([{ name: 'cv.pdf', buffer }]);
    jest
      .spyOn(AttachmentProcessingService.prototype, 'fetchAttachmentsByTarget')
      .mockResolvedValue([]);
    const createAttachment = jest
      .spyOn(
        AttachmentProcessingService.prototype,
        'createAttachmentFromBuffer',
      )
      .mockResolvedValue({ id: 'a', name: 'cv.pdf', fileId: 'f' });
    jest
      .spyOn(ToolCallsProcessing.prototype, 'saveCandidateCv')
      .mockResolvedValue('Saved "cv.pdf"');

    expect(await saveCv(buildCandidate('asha@home.example'))).toContain(
      'Saved',
    );
    expect(createAttachment).toHaveBeenCalledWith(
      { buffer, name: 'cv.pdf', targetCandidateId: 'candidate-1' },
      'token-1',
    );
  });

  it('should say nothing has arrived when the mailbox has no email from them', async () => {
    getLatestFilesFromSender.mockResolvedValue([]);

    expect(await saveCv(buildCandidate('asha@home.example'))).toMatch(
      /^No email with a file/,
    );
  });
});
