import { type ToolSet } from 'ai';

import { type ReplyCheckInput } from 'src/engine/core-modules/reply-check/types/reply-check.type';

import { WhatsappLeadAgentService } from '../whatsapp-lead-agent.service';

const file = {
  buffer: Buffer.from('jd'),
  filename: 'jd.pdf',
  mimeType: 'application/pdf',
};

const buildService = (
  callTools: (tools: ToolSet) => Promise<unknown> = async () => undefined,
  text = ' Thanks ',
) => {
  const handoffService = {
    submitClient: jest.fn().mockResolvedValue({ isFileSaved: true }),
    findLatestClientRequest: jest.fn().mockResolvedValue({
      projectId: 'project-1',
      clientContactId: 'contact-1',
    }),
    addToClientRequest: jest.fn().mockResolvedValue({ isFileSaved: true }),
    submitCandidate: jest.fn().mockResolvedValue({ isFileSaved: true }),
    passToRecruiter: jest.fn().mockResolvedValue(true),
  };
  const serviceAgreementService = {
    getStatusForClient: jest.fn().mockResolvedValue('Service agreement: sent.'),
    send: jest.fn().mockResolvedValue({ filename: 'agreement.pdf' }),
    recordSignedCopy: jest.fn().mockResolvedValue('Saved.'),
  };
  const generateText = jest.fn(async ({ options }) => {
    await callTools(options.tools);

    return {
      text,
      steps: [
        { toolResults: [{ toolName: 'get_agreement_status', output: 'sent' }] },
      ],
    };
  });
  const improve = jest.fn(
    async ({ draft }: ReplyCheckInput): Promise<string> => draft,
  );
  const onSubmitted = jest.fn().mockResolvedValue(undefined);
  const service = new WhatsappLeadAgentService(
    {
      resolveModelForAgentInWorkspace: async () => ({
        model: {},
        modelId: 'fast',
      }),
    } as never,
    { generateText } as never,
    handoffService as never,
    serviceAgreementService as never,
    { find: jest.fn() } as never,
    { findOneByOrFail: async () => ({ fastModel: 'fast' }) } as never,
    { improve } as never,
  );

  return {
    handoffService,
    serviceAgreementService,
    generateText,
    improve,
    onSubmitted,
    write: () =>
      service.writeMessage({
        workspaceId: 'workspace-1',
        clientContactId: 'contact-1',
        projectId: 'project-1',
        messages: [{ role: 'user', content: 'hi' }],
        instruction: 'Ask for the signed copy',
        isInsideTemplate: false,
      }),
    run: () =>
      service.runTurn({
        lead: { phoneE164: '+919876543210', stage: 'choose_lane' } as never,
        messages: [{ role: 'user', content: 'hi' }],
        workspaceId: 'workspace-1',
        profileName: 'Asha Rao',
        file,
        onSubmitted,
      }),
  };
};

const call = (tools: ToolSet, name: string, input: unknown) =>
  tools[name].execute!(input, {} as never);

describe('WhatsappLeadAgentService', () => {
  it('should reply without saving anything when the agent only talks', async () => {
    const { run, onSubmitted, generateText } = buildService();

    await expect(run()).resolves.toBe('Thanks');
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(generateText.mock.calls[0][0].options.system).toContain(
      'File waiting to be saved: jd.pdf',
    );
  });

  it('should write again without tools, with their results and the note last', async () => {
    const { run, improve, generateText } = buildService();

    improve.mockImplementation(({ write }) =>
      write({ kind: 'restart', note: 'NOTE' }),
    );

    await expect(run()).resolves.toBe('Thanks');

    const { options } = generateText.mock.calls[1][0];

    expect(options.tools).toBeUndefined();
    expect(options.messages.at(-1).content).toMatch(
      /get_agreement_status: "sent"[\s\S]*NOTE$/,
    );
  });

  it('should show the check what the recruiter asked for', async () => {
    const { write, improve } = buildService();

    await write();

    expect(await improve.mock.calls[0][0].getConversation()).toEqual([
      { from: 'them', text: 'hi' },
      { from: 'recruiter_instruction', text: 'Ask for the signed copy' },
    ]);
  });

  it('should submit the company and role exactly as the agent gives them', async () => {
    const { run, handoffService, onSubmitted } = buildService((tools) =>
      call(tools, 'submit_client_request', {
        companyName: 'Acme Steel',
        roleTitle: 'Plant Head, Pune',
        details: '15 years in steel',
        includeFile: true,
      }),
    );

    await run();

    expect(handoffService.submitClient).toHaveBeenCalledWith(
      expect.objectContaining({
        companyName: 'Acme Steel',
        roleTitle: 'Plant Head, Pune',
        details: '15 years in steel',
        file,
      }),
    );
    expect(onSubmitted).toHaveBeenCalledWith({
      lane: 'client',
      details: '15 years in steel',
      isFileSaved: true,
    });
  });

  it('should keep the waiting file when the agent leaves it out', async () => {
    const { run, handoffService, onSubmitted } = buildService((tools) =>
      call(tools, 'submit_candidate', {
        details: 'Wants a sales job',
        includeFile: false,
      }),
    );

    await run();

    expect(handoffService.submitCandidate).toHaveBeenCalledWith(
      expect.objectContaining({ file: null }),
    );
    expect(onSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'candidate', isFileSaved: false }),
    );
  });

  it('should tell the agent when there is no request to add to', async () => {
    let result: unknown;
    const { run, handoffService, onSubmitted } = buildService(async (tools) => {
      result = await call(tools, 'add_to_client_request', {
        details: 'Budget is 40 LPA',
        includeFile: false,
      });
    });

    handoffService.addToClientRequest.mockResolvedValue(null);
    await run();

    expect(result).toEqual({
      success: false,
      message: expect.stringContaining('submit_client_request'),
    });
    expect(onSubmitted).not.toHaveBeenCalled();
  });

  it('should pass a reminder to the recruiter', async () => {
    let result: unknown;
    const { run, handoffService } = buildService(async (tools) => {
      result = await call(tools, 'pass_to_recruiter', {
        note: 'Can you remind them once again?',
      });
    });

    await run();

    expect(handoffService.passToRecruiter).toHaveBeenCalledWith({
      workspaceId: 'workspace-1',
      phoneE164: '+919876543210',
      profileName: 'Asha Rao',
      note: 'Can you remind them once again?',
    });
    expect(result).toMatchObject({ success: true });
  });

  it('should not report a message as passed on when no role was found', async () => {
    let result: unknown;
    const { run, handoffService } = buildService(async (tools) => {
      result = await call(tools, 'pass_to_recruiter', { note: 'Any news?' });
    });

    handoffService.passToRecruiter.mockResolvedValue(false);
    await run();

    expect(result).toEqual({
      success: false,
      message: expect.stringContaining('do not submit it again'),
    });
  });

  it('should save the waiting file as the signed agreement', async () => {
    const { run, serviceAgreementService, onSubmitted } = buildService(
      (tools) => call(tools, 'record_signed_agreement', {}),
    );

    await run();

    expect(serviceAgreementService.recordSignedCopy).toHaveBeenCalledWith({
      scope: {
        workspaceId: 'workspace-1',
        projectId: 'project-1',
        clientContactId: 'contact-1',
      },
      file,
    });
    expect(onSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'client', isFileSaved: true }),
    );
  });

  it('should not send an agreement the client has not confirmed', async () => {
    let result: unknown;
    const { run, serviceAgreementService } = buildService(async (tools) => {
      result = await call(tools, 'send_service_agreement', {
        legalName: 'Acme Steel Private Limited',
        detailsConfirmedByClient: false,
      });
    });

    await run();

    expect(result).toMatchObject({ success: false });
    expect(serviceAgreementService.send).not.toHaveBeenCalled();
  });

  it('should fail the turn when the agent returns no reply', async () => {
    const { run } = buildService(undefined, ' ');

    await expect(run()).rejects.toThrow('no reply');
  });

  it('should write what the recruiter asked, without tools', async () => {
    let tools: ToolSet | undefined;
    const { write, generateText } = buildService(async (given) => {
      tools = given;
    }, 'Could you send the signed copy?');

    await expect(write()).resolves.toBe('Could you send the signed copy?');
    expect(tools).toBeUndefined();
    expect(generateText.mock.calls[0][0].options.system).toContain(
      'Ask for the signed copy',
    );
  });

  it('should write nothing when the message is no longer needed', async () => {
    const { write } = buildService(undefined, '#DONTRESPOND#');

    await expect(write()).resolves.toBeNull();
  });
});
