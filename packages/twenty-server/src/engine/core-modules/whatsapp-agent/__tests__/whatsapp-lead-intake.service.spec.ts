import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';

import { WhatsappLeadMessageEntity } from '../entities/whatsapp-lead-message.entity';
import { WhatsappLeadEntity } from '../entities/whatsapp-lead.entity';
import { WhatsappAgentMediaService } from '../whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from '../whatsapp-cloud-sender.service';
import { WhatsappLeadAgentService } from '../whatsapp-lead-agent.service';
import { WhatsappLeadIntakeService } from '../whatsapp-lead-intake.service';

const INTAKE_WORKSPACE_ID = '22222222-2222-4222-8222-222222222222';

describe('WhatsappLeadIntakeService', () => {
  const phoneE164 = '+919876543210';

  let service: WhatsappLeadIntakeService;
  let leadRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };
  let leadMessageRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };
  let sender: { sendText: jest.Mock; sendTemplate: jest.Mock };
  let mediaService: { downloadMedia: jest.Mock };
  let agentService: { runTurn: jest.Mock; writeMessage: jest.Mock };
  const originalIntakeWorkspaceId = process.env.WHATSAPP_INTAKE_WORKSPACE_ID;

  beforeEach(async () => {
    leadRepository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (lead) => lead),
      create: jest.fn((lead) => lead),
    };
    leadMessageRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (message) => message),
      create: jest.fn((message) => message),
    };
    sender = {
      sendText: jest
        .fn()
        .mockResolvedValue([{ text: 'sent', messageId: 'm1' }]),
      sendTemplate: jest.fn().mockResolvedValue({ messageId: 'm2' }),
    };
    mediaService = {
      downloadMedia: jest.fn().mockResolvedValue({
        buffer: Buffer.from('file-bytes'),
        mimeType: 'application/pdf',
      }),
    };
    agentService = {
      runTurn: jest.fn().mockResolvedValue('Agent reply'),
      writeMessage: jest.fn().mockResolvedValue('Please send the signed copy'),
    };
    process.env.WHATSAPP_INTAKE_WORKSPACE_ID = INTAKE_WORKSPACE_ID;

    const moduleRef = await Test.createTestingModule({
      providers: [
        WhatsappLeadIntakeService,
        {
          provide: getRepositoryToken(WhatsappLeadEntity),
          useValue: leadRepository,
        },
        {
          provide: getRepositoryToken(WhatsappLeadMessageEntity),
          useValue: leadMessageRepository,
        },
        { provide: WhatsappAgentMediaService, useValue: mediaService },
        { provide: WhatsappCloudSenderService, useValue: sender },
        {
          provide: CacheLockService,
          useValue: { withLock: (callback: () => Promise<void>) => callback() },
        },
        { provide: WhatsappLeadAgentService, useValue: agentService },
      ],
    }).compile();

    service = moduleRef.get(WhatsappLeadIntakeService);
  });

  afterEach(() => {
    if (originalIntakeWorkspaceId === undefined) {
      delete process.env.WHATSAPP_INTAKE_WORKSPACE_ID;
    } else {
      process.env.WHATSAPP_INTAKE_WORKSPACE_ID = originalIntakeWorkspaceId;
    }
  });

  const buildLead = (overrides: Record<string, unknown> = {}) => {
    const lead: Record<string, unknown> = {
      id: 'lead-1',
      phoneE164,
      lane: null,
      stage: 'choose_lane',
      details: null,
      filename: null,
      mimeType: null,
      fileBase64: null,
      workspaceId: null,
      userWorkspaceId: null,
      ...overrides,
    };

    leadRepository.findOne.mockResolvedValue(lead);

    return lead;
  };

  const sendMessage = (message: Record<string, unknown>) =>
    service.handleUnknownNumber({
      message: { id: 'wamid-1', ...message },
      phoneE164,
      fromPhone: '919876543210',
      profileName: 'Asha Rao',
    });

  const cvMessage = {
    type: 'document',
    document: { id: 'media-1', filename: 'cv.txt' },
  };

  it('creates a core lead row and logs the inbound message for an unknown number', async () => {
    leadRepository.findOne.mockResolvedValue(null);

    await service.handleUnknownNumber({
      message: { id: 'lab_in_1', text: { body: 'hi' } },
      phoneE164,
      fromPhone: '919876543210',
    });

    expect(leadRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ phoneE164, stage: 'choose_lane' }),
    );
    expect(leadMessageRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'in',
        body: 'hi',
        externalMessageId: 'lab_in_1',
      }),
    );
    expect(sender.sendText).toHaveBeenCalledWith('919876543210', 'Agent reply');
  });

  it('stamps the workspace when the phone is bound and lists only unclassified leads', async () => {
    const lead = {
      id: 'lead-1',
      phoneE164,
      lane: 'candidate',
      stage: 'ready',
      details: 'hi',
      workspaceId: null,
      userWorkspaceId: null,
    };
    leadRepository.findOne.mockResolvedValue(lead);
    leadRepository.find.mockResolvedValue([lead]);

    await service.markBound({
      phoneE164,
      workspaceId: 'workspace-1',
      userWorkspaceId: 'user-workspace-1',
    });

    expect(leadRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: 'workspace-1',
        userWorkspaceId: 'user-workspace-1',
      }),
    );

    const leads = await service.listUnclassifiedLeads();

    expect(leadRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({ where: { workspaceId: expect.anything() } }),
    );
    expect(leads).toEqual([
      expect.objectContaining({ id: 'lead-1', phoneE164, lane: 'candidate' }),
    ]);
  });

  it('returns the core transcript for a phone number', async () => {
    leadRepository.findOne.mockResolvedValue({ id: 'lead-1', phoneE164 });
    leadMessageRepository.find.mockResolvedValue([
      { id: 'm1', direction: 'in', body: 'hi' },
    ]);

    const transcript = await service.getLeadTranscript(phoneE164);

    expect(leadMessageRepository.find).toHaveBeenCalledWith({
      where: { leadId: 'lead-1' },
      order: { createdAt: 'ASC' },
    });
    expect(transcript).toEqual([{ id: 'm1', direction: 'in', body: 'hi' }]);
  });

  it('matches a lead by the last 10 digits when the lab passes a local number', async () => {
    leadRepository.findOne.mockResolvedValue(null);
    leadRepository.find.mockResolvedValue([
      { id: 'lead-1', phoneE164: '+919876543210' },
    ]);
    leadMessageRepository.find.mockResolvedValue([
      { id: 'm1', direction: 'in', body: 'hi' },
    ]);

    const transcript = await service.getLeadTranscript('9876543210');

    expect(leadMessageRepository.find).toHaveBeenCalledWith({
      where: { leadId: 'lead-1' },
      order: { createdAt: 'ASC' },
    });
    expect(transcript).toHaveLength(1);
  });

  it('should give the agent the conversation oldest first, starting with the person', async () => {
    buildLead();
    leadMessageRepository.find.mockResolvedValue([
      { direction: 'in', body: "It's for Acme Steel." },
      { direction: 'out', body: 'Which company is this for?' },
      { direction: 'in', body: 'Plant head in Pune' },
      { direction: 'out', body: 'An older reply' },
    ]);

    await sendMessage({ text: { body: "It's for Acme Steel." } });

    expect(agentService.runTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: INTAKE_WORKSPACE_ID,
        profileName: 'Asha Rao',
        file: null,
        messages: [
          { role: 'user', content: 'Plant head in Pune' },
          { role: 'assistant', content: 'Which company is this for?' },
          { role: 'user', content: "It's for Acme Steel." },
        ],
      }),
    );
    expect(sender.sendText).toHaveBeenCalledWith('919876543210', 'Agent reply');
  });

  it('should give the agent the file, its caption and its text', async () => {
    buildLead();
    mediaService.downloadMedia.mockResolvedValue({
      buffer: Buffer.from('Plant head, Pune'),
      mimeType: 'text/plain',
    });

    await sendMessage({
      type: 'document',
      document: { id: 'media-1', filename: 'jd.txt', caption: 'Updated JD' },
    });

    expect(leadMessageRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ body: '[document: jd.txt]\nUpdated JD' }),
    );
    expect(agentService.runTurn).toHaveBeenCalledWith(
      expect.objectContaining({
        file: {
          buffer: Buffer.from('Plant head, Pune'),
          filename: 'jd.txt',
          mimeType: 'text/plain',
        },
        messages: [
          {
            role: 'user',
            content: '[Text of the waiting file jd.txt]\nPlant head, Pune',
          },
        ],
      }),
    );
  });

  it.each([
    [true, null],
    [false, Buffer.from('file-bytes').toString('base64')],
  ])(
    'should record the submission when isFileSaved is %s',
    async (isFileSaved, fileBase64) => {
      const lead = buildLead();
      agentService.runTurn.mockImplementation(async ({ onSubmitted }) => {
        await onSubmitted({
          lane: 'candidate',
          details: '10 years in sales',
          isFileSaved,
        });

        return 'Thanks';
      });

      await sendMessage(cvMessage);

      expect(lead).toMatchObject({
        stage: 'submitted',
        lane: 'candidate',
        details: '10 years in sales',
        workspaceId: INTAKE_WORKSPACE_ID,
        fileBase64,
      });
    },
  );

  it('should ignore a message that was already handled when Meta redelivers it', async () => {
    buildLead({ lane: 'candidate', stage: 'candidate_cv' });
    leadMessageRepository.findOne.mockResolvedValue({ id: 'message-1' });

    await sendMessage(cvMessage);

    expect(agentService.runTurn).not.toHaveBeenCalled();
    expect(sender.sendText).not.toHaveBeenCalled();
  });

  it('should keep the CV and the stage when no intake workspace is set', async () => {
    delete process.env.WHATSAPP_INTAKE_WORKSPACE_ID;
    const lead = buildLead({ lane: 'candidate', stage: 'candidate_cv' });

    await expect(sendMessage(cvMessage)).rejects.toThrow(
      'WHATSAPP_INTAKE_WORKSPACE_ID',
    );

    expect(lead.stage).toBe('candidate_cv');
    expect(lead.fileBase64).toBe(Buffer.from('file-bytes').toString('base64'));
  });

  it('should only treat submitted numbers without a login as intake leads', async () => {
    buildLead({ workspaceId: INTAKE_WORKSPACE_ID });
    await expect(service.isIntakeLead(phoneE164)).resolves.toBe(true);

    buildLead({
      workspaceId: INTAKE_WORKSPACE_ID,
      userWorkspaceId: 'user-workspace-1',
    });
    await expect(service.isIntakeLead(phoneE164)).resolves.toBe(false);
  });

  describe('writeToLead', () => {
    const write = (lastInboundHoursAgo: number) => {
      leadMessageRepository.findOne.mockResolvedValue({
        createdAt: new Date(Date.now() - lastInboundHoursAgo * 3_600_000),
      });

      return service.writeToLead({
        lead: buildLead({ stage: 'submitted' }) as never,
        workspaceId: INTAKE_WORKSPACE_ID,
        clientContactId: 'contact-1',
        projectId: 'project-1',
        instruction: 'Ask for the signed copy',
        firstName: 'Asha',
        role: 'Plant Head',
      });
    };

    it('should send the message and keep it in the transcript', async () => {
      await expect(write(1)).resolves.toEqual({
        sent: true,
        text: 'Please send the signed copy',
      });
      expect(sender.sendText).toHaveBeenCalledWith(
        '919876543210',
        'Please send the signed copy',
      );
      expect(leadMessageRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ leadId: 'lead-1', direction: 'out' }),
      );
    });

    it('should use the approved template after 24 hours', async () => {
      await expect(write(25)).resolves.toMatchObject({
        sent: true,
        text: expect.stringContaining('Plant Head'),
      });
      expect(agentService.writeMessage).toHaveBeenCalledWith(
        expect.objectContaining({ isInsideTemplate: true }),
      );
      expect(sender.sendText).not.toHaveBeenCalled();
      expect(sender.sendTemplate).toHaveBeenCalledWith(
        expect.objectContaining({
          to: '919876543210',
          parameters: ['Asha', 'Plant Head', 'Please send the signed copy'],
        }),
      );
      expect(leadMessageRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ direction: 'out', externalMessageId: 'm2' }),
      );
    });

    it('should not log a template that was not accepted', async () => {
      sender.sendTemplate.mockResolvedValue(null);

      await expect(write(25)).resolves.toMatchObject({ sent: false });
      expect(leadMessageRepository.save).not.toHaveBeenCalled();
    });

    it('should report a message the agent or WhatsApp held back', async () => {
      agentService.writeMessage.mockResolvedValueOnce(null);
      await expect(write(1)).resolves.toMatchObject({ sent: false });
      expect(sender.sendText).not.toHaveBeenCalled();

      sender.sendText.mockResolvedValue([]);
      await expect(write(1)).resolves.toMatchObject({ sent: false });
      expect(leadMessageRepository.save).not.toHaveBeenCalled();
    });
  });

  it('should not treat a number with its own login as an intake lead', async () => {
    buildLead({ workspaceId: INTAKE_WORKSPACE_ID, userWorkspaceId: 'uw-1' });

    await expect(
      service.findIntakeLead({ workspaceId: INTAKE_WORKSPACE_ID, phoneE164 }),
    ).resolves.toBeNull();
  });
});
