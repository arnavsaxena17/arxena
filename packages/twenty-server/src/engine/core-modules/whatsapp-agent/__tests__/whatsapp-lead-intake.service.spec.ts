import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { In } from 'typeorm';

import { CacheLockService } from 'src/engine/core-modules/cache-lock/cache-lock.service';

import { AgentMessageLogService } from '../agent-message-log.service';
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
    delete: jest.Mock;
  };
  let sender: {
    sendText: jest.Mock;
    sendTemplate: jest.Mock;
    getAgentPhoneNumberId: jest.Mock;
  };
  let messageLogService: {
    findLatestClientRole: jest.Mock;
    findCopiedLeadMessageIds: jest.Mock;
    findClientMessages: jest.Mock;
    findLastClientInboundAt: jest.Mock;
    existsByExternalMessageId: jest.Mock;
    log: jest.Mock;
  };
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
      delete: jest.fn(),
    };
    sender = {
      sendText: jest
        .fn()
        .mockResolvedValue([{ text: 'sent', messageId: 'm1' }]),
      sendTemplate: jest.fn().mockResolvedValue({ messageId: 'm2' }),
      getAgentPhoneNumberId: jest.fn().mockReturnValue('agent-number'),
    };
    messageLogService = {
      findLatestClientRole: jest.fn().mockResolvedValue({
        clientContactId: 'contact-1',
        projectId: 'project-1',
      }),
      findCopiedLeadMessageIds: jest.fn().mockResolvedValue(new Set()),
      findClientMessages: jest.fn().mockResolvedValue([]),
      findLastClientInboundAt: jest.fn().mockResolvedValue(null),
      existsByExternalMessageId: jest.fn().mockResolvedValue(false),
      log: jest.fn().mockResolvedValue('chat-message-1'),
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
        { provide: AgentMessageLogService, useValue: messageLogService },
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

  describe('moving the chat to chatMessage', () => {
    const sentAt = new Date('2026-12-26T09:30:38.000Z');
    const repliedAt = new Date('2026-12-26T09:30:40.000Z');

    beforeEach(() => {
      const stored = [
        {
          id: 'lm-1',
          direction: 'in',
          body: 'Looking for an HR head',
          externalMessageId: 'wamid-in',
          createdAt: sentAt,
        },
        {
          id: 'lm-2',
          direction: 'out',
          body: 'Which company?',
          externalMessageId: 'wamid-out',
          createdAt: repliedAt,
        },
      ];

      leadMessageRepository.find.mockImplementation(async ({ order }) =>
        order.createdAt === 'ASC' ? [...stored] : [...stored].reverse(),
      );
    });

    it('should move the earlier messages in order once the role is sent', async () => {
      buildLead();
      agentService.runTurn.mockImplementation(async ({ onSubmitted }) => {
        await onSubmitted({ lane: 'client', details: '', isFileSaved: false });

        return 'Thanks';
      });

      await sendMessage({ text: { body: 'Acme Steel' } });

      expect(messageLogService.log.mock.calls.map(([row]) => row)).toEqual([
        expect.objectContaining({
          workspaceId: INTAKE_WORKSPACE_ID,
          lane: 'client',
          direction: 'in',
          text: 'Looking for an HR head',
          phoneFrom: phoneE164,
          phoneTo: 'agent-number',
          externalMessageId: 'wamid-in',
          clientContactId: 'contact-1',
          projectId: 'project-1',
          createdAt: sentAt,
          messageObj: expect.objectContaining({ leadMessageId: 'lm-1' }),
        }),
        expect.objectContaining({
          direction: 'out',
          text: 'Which company?',
          phoneFrom: 'agent-number',
          phoneTo: phoneE164,
          createdAt: repliedAt,
          messageObj: expect.objectContaining({ leadMessageId: 'lm-2' }),
        }),
      ]);
      expect(leadMessageRepository.delete).toHaveBeenCalledWith({
        id: In(['lm-1', 'lm-2']),
      });
    });

    it('should not add a message that is already in chatMessage', async () => {
      buildLead({ lane: 'client', workspaceId: INTAKE_WORKSPACE_ID });
      messageLogService.findCopiedLeadMessageIds.mockResolvedValue(
        new Set(['lm-1']),
      );

      await sendMessage({ text: { body: 'hi' } });

      expect(messageLogService.log).toHaveBeenCalledTimes(1);
      expect(messageLogService.log).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Which company?' }),
      );
    });

    it('should keep a message in intake when saving it to chatMessage failed', async () => {
      buildLead({ lane: 'client', workspaceId: INTAKE_WORKSPACE_ID });
      messageLogService.log.mockResolvedValueOnce(null);

      await sendMessage({ text: { body: 'hi' } });

      expect(leadMessageRepository.delete).toHaveBeenCalledWith({
        id: In(['lm-2']),
      });
    });

    it('should save the message when the reply fails', async () => {
      buildLead({ lane: 'client', workspaceId: INTAKE_WORKSPACE_ID });
      agentService.runTurn.mockRejectedValue(new Error('model down'));

      await expect(sendMessage({ text: { body: 'hi' } })).rejects.toThrow(
        'model down',
      );

      expect(messageLogService.log).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['no role was sent yet', {}],
      ['a candidate', { lane: 'candidate', workspaceId: INTAKE_WORKSPACE_ID }],
      [
        'a client with a login',
        {
          lane: 'client',
          workspaceId: INTAKE_WORKSPACE_ID,
          userWorkspaceId: 'uw-1',
        },
      ],
    ])('should move nothing for %s', async (_label, overrides) => {
      buildLead(overrides);

      await sendMessage({ text: { body: 'hi' } });

      expect(messageLogService.log).not.toHaveBeenCalled();
      expect(leadMessageRepository.delete).not.toHaveBeenCalled();
    });

    it('should still answer when moving fails', async () => {
      buildLead({ lane: 'client', workspaceId: INTAKE_WORKSPACE_ID });
      messageLogService.findCopiedLeadMessageIds.mockRejectedValue(
        new Error('database down'),
      );

      await sendMessage({ text: { body: 'hi' } });

      expect(sender.sendText).toHaveBeenCalledTimes(1);
      expect(leadMessageRepository.delete).not.toHaveBeenCalled();
    });
  });

  describe('once a role was sent', () => {
    beforeEach(() => {
      buildLead({
        lane: 'client',
        stage: 'submitted',
        details: 'HR head',
        workspaceId: INTAKE_WORKSPACE_ID,
      });
    });

    it('should remember the chat from chatMessage, in order with what is waiting', async () => {
      messageLogService.findClientMessages.mockResolvedValue([
        { direction: 'out', body: 'Thanks', createdAt: new Date(2000) },
        { direction: 'in', body: 'HR head', createdAt: new Date(1000) },
      ]);
      leadMessageRepository.find.mockResolvedValue([
        { id: 'lm-3', direction: 'in', body: 'Hi', createdAt: new Date(3000) },
      ]);

      await sendMessage({ text: { body: 'Hi' } });

      expect(agentService.runTurn.mock.calls[0][0].messages).toEqual([
        { role: 'user', content: 'HR head' },
        { role: 'assistant', content: 'Thanks' },
        { role: 'user', content: 'Hi' },
      ]);
    });

    it('should start over when the role was deleted in the CRM', async () => {
      messageLogService.findLatestClientRole.mockResolvedValue(null);

      await sendMessage({ text: { body: 'Hi' } });

      expect(agentService.runTurn).toHaveBeenCalledWith(
        expect.objectContaining({
          lead: expect.objectContaining({
            stage: 'choose_lane',
            lane: null,
            details: null,
            workspaceId: INTAKE_WORKSPACE_ID,
          }),
        }),
      );
      expect(messageLogService.log).not.toHaveBeenCalled();
    });

    it('should ignore a redelivered message that was already moved', async () => {
      messageLogService.existsByExternalMessageId.mockResolvedValue(true);

      await sendMessage({ text: { body: 'Hi' } });

      expect(agentService.runTurn).not.toHaveBeenCalled();
    });

    it('should see an open reply window from a moved message', async () => {
      messageLogService.findLastClientInboundAt.mockResolvedValue(new Date());

      await service.writeToLead({
        lead: (await leadRepository.findOne()) as never,
        workspaceId: INTAKE_WORKSPACE_ID,
        clientContactId: 'contact-1',
        projectId: 'project-1',
        instruction: 'Ask for the signed copy',
        firstName: 'Asha',
        role: 'Plant Head',
      });

      expect(sender.sendText).toHaveBeenCalled();
      expect(sender.sendTemplate).not.toHaveBeenCalled();
    });
  });

  it('should not treat a number with its own login as an intake lead', async () => {
    buildLead({ workspaceId: INTAKE_WORKSPACE_ID, userWorkspaceId: 'uw-1' });

    await expect(
      service.findIntakeLead({ workspaceId: INTAKE_WORKSPACE_ID, phoneE164 }),
    ).resolves.toBeNull();
  });
});
