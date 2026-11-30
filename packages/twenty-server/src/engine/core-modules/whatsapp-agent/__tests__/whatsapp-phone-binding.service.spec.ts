import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';

import { WhatsappCloudSenderService } from '../whatsapp-cloud-sender.service';
import { WhatsappPhoneBindingService } from '../whatsapp-phone-binding.service';
import { createWhatsappSignupRef } from '../utils/whatsapp-signup-ref.util';

describe('WhatsappPhoneBindingService', () => {
  const userWorkspaceId = 'user-workspace-id';
  const phoneE164 = '+919999999999';

  let service: WhatsappPhoneBindingService;
  let repository: {
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let sender: { sendText: jest.Mock; getAgentPhoneNumberId: jest.Mock };

  const signupRef = createWhatsappSignupRef(phoneE164)!;

  beforeEach(async () => {
    repository = {
      findOne: jest.fn(),
      update: jest.fn(),
    };
    sender = {
      sendText: jest.fn().mockResolvedValue(undefined),
      getAgentPhoneNumberId: jest.fn().mockReturnValue('agent-number-id'),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        WhatsappPhoneBindingService,
        {
          provide: getRepositoryToken(UserWorkspaceEntity),
          useValue: repository,
        },
        { provide: WhatsappCloudSenderService, useValue: sender },
      ],
    }).compile();

    service = moduleRef.get(WhatsappPhoneBindingService);
  });

  it('binds the phone and sends a confirmation', async () => {
    repository.findOne
      .mockResolvedValueOnce({ id: userWorkspaceId, whatsappPhoneE164: null })
      .mockResolvedValueOnce(null);

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'bound', phoneE164 });
    expect(repository.update).toHaveBeenCalledWith(
      userWorkspaceId,
      expect.objectContaining({
        whatsappPhoneE164: phoneE164,
        whatsappStatus: 'ACTIVE',
        whatsappAgentNumberId: 'agent-number-id',
      }),
    );
    expect(sender.sendText).toHaveBeenCalledTimes(1);
  });

  it('is a no-op when the phone is already bound to this workspace', async () => {
    repository.findOne.mockResolvedValueOnce({
      id: userWorkspaceId,
      whatsappPhoneE164: phoneE164,
    });

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'already-bound', phoneE164 });
    expect(repository.update).not.toHaveBeenCalled();
    expect(sender.sendText).not.toHaveBeenCalled();
  });

  it('reports a conflict when another workspace holds the phone', async () => {
    repository.findOne
      .mockResolvedValueOnce({ id: userWorkspaceId, whatsappPhoneE164: null })
      .mockResolvedValueOnce({
        id: 'other-user-workspace',
        whatsappPhoneE164: phoneE164,
      });

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'conflict', phoneE164 });
    expect(repository.update).not.toHaveBeenCalled();
    expect(sender.sendText).not.toHaveBeenCalled();
  });

  it('reports a conflict when the unique index rejects the write', async () => {
    repository.findOne
      .mockResolvedValueOnce({ id: userWorkspaceId, whatsappPhoneE164: null })
      .mockResolvedValueOnce(null);
    repository.update.mockRejectedValueOnce({ code: '23505' });

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'conflict', phoneE164 });
    expect(sender.sendText).not.toHaveBeenCalled();
  });

  it('rejects an invalid signature without touching the database', async () => {
    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: 'deadbeefdeadbeef',
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'invalid-ref' });
    expect(repository.findOne).not.toHaveBeenCalled();
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('does not fail the binding when the confirmation send throws', async () => {
    repository.findOne
      .mockResolvedValueOnce({ id: userWorkspaceId, whatsappPhoneE164: null })
      .mockResolvedValueOnce(null);
    sender.sendText.mockRejectedValueOnce(new Error('graph down'));

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'bound', phoneE164 });
  });
});
