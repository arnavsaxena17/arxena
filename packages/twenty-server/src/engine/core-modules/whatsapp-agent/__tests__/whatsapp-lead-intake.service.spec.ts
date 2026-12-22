import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { DecisionsService } from 'src/engine/metadata-modules/ai/ai-decisions/services/decisions.service';

import { WhatsappLeadEntity } from '../entities/whatsapp-lead.entity';
import { WhatsappLeadMessageEntity } from '../entities/whatsapp-lead-message.entity';
import { WhatsappAgentMediaService } from '../whatsapp-agent-media.service';
import { WhatsappCloudSenderService } from '../whatsapp-cloud-sender.service';
import { WhatsappLeadIntakeService } from '../whatsapp-lead-intake.service';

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
    find: jest.Mock;
    save: jest.Mock;
    create: jest.Mock;
  };
  let sender: { sendText: jest.Mock };
  let decisionsService: { isConfigured: jest.Mock; evaluate: jest.Mock };

  beforeEach(async () => {
    leadRepository = {
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (lead) => lead),
      create: jest.fn((lead) => lead),
    };
    leadMessageRepository = {
      find: jest.fn().mockResolvedValue([]),
      save: jest.fn(async (message) => message),
      create: jest.fn((message) => message),
    };
    sender = {
      sendText: jest
        .fn()
        .mockResolvedValue([{ text: 'sent', messageId: 'm1' }]),
    };
    decisionsService = {
      isConfigured: jest.fn().mockReturnValue(false),
      evaluate: jest.fn(),
    };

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
        { provide: DecisionsService, useValue: decisionsService },
        { provide: WhatsappAgentMediaService, useValue: {} },
        { provide: WhatsappCloudSenderService, useValue: sender },
      ],
    }).compile();

    service = moduleRef.get(WhatsappLeadIntakeService);
  });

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
    expect(sender.sendText).toHaveBeenCalledWith(
      '919876543210',
      'Hi! Are you looking to hire, or are you looking for a new role?',
    );
  });

  it('classifies the lane and sends a signup link once the lead picks one', async () => {
    const lead = {
      id: 'lead-1',
      phoneE164,
      lane: null,
      stage: 'choose_lane',
      details: null,
      filename: null,
      mimeType: null,
      fileBase64: null,
    };
    leadRepository.findOne.mockResolvedValue(lead);

    await service.handleUnknownNumber({
      message: { id: 'lab_in_2', text: { body: 'I am looking for a job' } },
      phoneE164,
      fromPhone: '919876543210',
    });

    expect(leadRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ lane: 'candidate', stage: 'candidate_cv' }),
    );
    expect(sender.sendText).toHaveBeenCalledWith(
      '919876543210',
      expect.stringContaining('upload your CV'),
    );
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
});
