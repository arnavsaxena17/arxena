import { type ToolSet } from 'ai';

import { WhatsappLeadAgentService } from '../whatsapp-lead-agent.service';

const file = { buffer: Buffer.from('jd'), filename: 'jd.pdf' };

const buildService = (
  callTools: (tools: ToolSet) => Promise<unknown> = async () => undefined,
  text = ' Thanks ',
) => {
  const handoffService = {
    submitClient: jest.fn().mockResolvedValue({ isFileSaved: true }),
    addToClientRequest: jest.fn().mockResolvedValue({ isFileSaved: true }),
    submitCandidate: jest.fn().mockResolvedValue({ isFileSaved: true }),
  };
  const generateText = jest.fn(async ({ options }) => {
    await callTools(options.tools);

    return { text };
  });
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
    { findOneByOrFail: async () => ({ fastModel: 'fast' }) } as never,
  );

  return {
    handoffService,
    generateText,
    onSubmitted,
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

  it('should fail the turn when the agent returns no reply', async () => {
    const { run } = buildService(undefined, ' ');

    await expect(run()).rejects.toThrow('no reply');
  });
});
