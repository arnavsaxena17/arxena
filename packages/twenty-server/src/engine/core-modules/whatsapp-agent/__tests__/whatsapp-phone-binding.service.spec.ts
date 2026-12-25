import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';
import { UserRoleService } from 'src/engine/metadata-modules/user-role/user-role.service';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';

import { STANDARD_ROLE } from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-role.constant';
import { PersonResolverService } from 'src/modules/person-link/services/person-resolver.service';

import { WhatsappCloudSenderService } from '../whatsapp-cloud-sender.service';
import { WhatsappPhoneBindingService } from '../whatsapp-phone-binding.service';
import {
  createClientWhatsappSignupRef,
  createWhatsappSignupRef,
} from '../utils/whatsapp-signup-ref.util';

describe('WhatsappPhoneBindingService', () => {
  const userWorkspaceId = 'user-workspace-id';
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const phoneE164 = '+919999999999';

  let service: WhatsappPhoneBindingService;
  let repository: {
    findOne: jest.Mock;
    update: jest.Mock;
  };
  let sender: { sendText: jest.Mock; getAgentPhoneNumberId: jest.Mock };
  let dataSource: { query: jest.Mock };
  let globalWorkspaceOrmManager: {
    executeInWorkspaceContext: jest.Mock;
    getRepository: jest.Mock;
  };
  let workspaceMemberRepository: {
    find: jest.Mock;
    insert: jest.Mock;
    update: jest.Mock;
  };

  let userRoleService: {
    getRolesByUserWorkspaces: jest.Mock;
    assignRoleToManyUserWorkspace: jest.Mock;
  };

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
    dataSource = { query: jest.fn().mockResolvedValue([]) };
    workspaceMemberRepository = {
      find: jest.fn().mockResolvedValue([]),
      insert: jest.fn().mockResolvedValue({ identifiers: [{ id: 'wm-1' }] }),
      update: jest.fn().mockResolvedValue(undefined),
    };
    globalWorkspaceOrmManager = {
      executeInWorkspaceContext: jest.fn(
        async (callback: () => Promise<void>) => callback(),
      ),
      getRepository: jest.fn().mockResolvedValue(workspaceMemberRepository),
    };

    userRoleService = {
      getRolesByUserWorkspaces: jest.fn().mockResolvedValue(new Map()),
      assignRoleToManyUserWorkspace: jest.fn().mockResolvedValue(undefined),
    };

    const moduleRef = await Test.createTestingModule({
      providers: [
        WhatsappPhoneBindingService,
        {
          provide: getRepositoryToken(UserWorkspaceEntity),
          useValue: repository,
        },
        { provide: WhatsappCloudSenderService, useValue: sender },
        { provide: UserRoleService, useValue: userRoleService },
        { provide: getDataSourceToken(), useValue: dataSource },
        {
          provide: GlobalWorkspaceOrmManager,
          useValue: globalWorkspaceOrmManager,
        },
        {
          provide: PersonResolverService,
          useValue: {
            resolveOne: jest
              .fn()
              .mockResolvedValue({ outcome: 'created', personId: 'person-1' }),
          },
        },
      ],
    }).compile();

    service = moduleRef.get(WhatsappPhoneBindingService);
  });

  it('binds the phone and sends a confirmation', async () => {
    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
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
      workspaceId,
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

  it('reports a conflict when another user workspace in the same workspace holds the phone', async () => {
    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce({
        id: 'other-user-workspace',
        workspaceId,
        whatsappPhoneE164: phoneE164,
      });

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'conflict', phoneE164 });
    expect(repository.findOne).toHaveBeenLastCalledWith({
      where: { whatsappPhoneE164: phoneE164, workspaceId },
    });
    expect(repository.update).not.toHaveBeenCalled();
    expect(sender.sendText).not.toHaveBeenCalled();
  });

  it('allows the same phone in a different workspace', async () => {
    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce(null);

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'bound', phoneE164 });
    expect(repository.update).toHaveBeenCalled();
  });

  it('reports a conflict when the unique index rejects the write', async () => {
    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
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
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce(null);
    sender.sendText.mockRejectedValueOnce(new Error('graph down'));

    const result = await service.bindPhoneToUserWorkspace({
      ref: signupRef.ref,
      sig: signupRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'bound', phoneE164 });
  });

  it('provisions a CLIENT_TYPE member and clientContact for a client signup ref', async () => {
    const clientRef = createClientWhatsappSignupRef({
      phoneE164,
      workspaceId,
      companyId: '22222222-2222-4222-8222-222222222222',
    })!;

    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce(null);
    dataSource.query
      .mockResolvedValueOnce([{ id: 'client-role' }])
      .mockResolvedValueOnce([]) // existing clientContact
      .mockResolvedValueOnce([]) // contact a recruiter added earlier
      .mockResolvedValueOnce([]); // insert clientContact

    const result = await service.bindPhoneToUserWorkspace({
      ref: clientRef.ref,
      sig: clientRef.sig,
      userWorkspaceId,
    });

    expect(result).toEqual({ status: 'bound', phoneE164 });
    expect(workspaceMemberRepository.insert).toHaveBeenCalledWith(
      expect.objectContaining({ typeWorkspaceMember: 'CLIENT_TYPE' }),
    );
    expect(userRoleService.assignRoleToManyUserWorkspace).toHaveBeenCalledWith({
      workspaceId,
      userWorkspaceIds: [userWorkspaceId],
      roleId: 'client-role',
    });
    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO'),
      expect.arrayContaining([
        'person-1',
        '22222222-2222-4222-8222-222222222222',
        null,
        'user-1',
        'wm-1',
      ]),
    );
  });

  it('should claim the contact a recruiter already added for the same person and company', async () => {
    const clientRef = createClientWhatsappSignupRef({
      phoneE164,
      workspaceId,
      companyId: '22222222-2222-4222-8222-222222222222',
    })!;

    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce(null);
    dataSource.query
      .mockResolvedValueOnce([{ id: 'client-role' }])
      .mockResolvedValueOnce([]) // no contact for this member yet
      .mockResolvedValueOnce([{ id: 'contact-1' }]); // added by a recruiter

    await service.bindPhoneToUserWorkspace({
      ref: clientRef.ref,
      sig: clientRef.sig,
      userWorkspaceId,
    });

    expect(dataSource.query).toHaveBeenCalledWith(
      expect.stringContaining('UPDATE'),
      ['contact-1', 'user-1', 'wm-1', null],
    );
    expect(dataSource.query).not.toHaveBeenCalledWith(
      expect.stringContaining('INSERT INTO'),
      expect.anything(),
    );
  });

  it('keeps the admin role of a workspace owner who signs up as a client', async () => {
    const clientRef = createClientWhatsappSignupRef({
      phoneE164,
      workspaceId,
    })!;

    repository.findOne
      .mockResolvedValueOnce({
        id: userWorkspaceId,
        workspaceId,
        userId: 'user-1',
        whatsappPhoneE164: null,
      })
      .mockResolvedValueOnce(null);
    userRoleService.getRolesByUserWorkspaces.mockResolvedValue(
      new Map([
        [
          userWorkspaceId,
          [{ universalIdentifier: STANDARD_ROLE.admin.universalIdentifier }],
        ],
      ]),
    );

    await service.bindPhoneToUserWorkspace({
      ref: clientRef.ref,
      sig: clientRef.sig,
      userWorkspaceId,
    });

    expect(
      userRoleService.assignRoleToManyUserWorkspace,
    ).not.toHaveBeenCalled();
  });
});
