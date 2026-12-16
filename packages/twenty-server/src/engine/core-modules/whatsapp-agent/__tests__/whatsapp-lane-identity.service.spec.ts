import { Test } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';

import { UserWorkspaceEntity } from 'src/engine/core-modules/user-workspace/user-workspace.entity';

import { WhatsappLaneIdentityService } from '../whatsapp-lane-identity.service';

describe('WhatsappLaneIdentityService', () => {
  const phoneE164 = '+919841193769';
  const workspaceId = '11111111-1111-4111-8111-111111111111';
  const userWorkspace = {
    id: 'user-workspace-1',
    workspaceId,
    userId: 'user-1',
  };

  let service: WhatsappLaneIdentityService;
  let userWorkspaceRepository: { findOne: jest.Mock };
  let dataSource: { query: jest.Mock };

  beforeEach(async () => {
    userWorkspaceRepository = { findOne: jest.fn() };
    dataSource = { query: jest.fn() };

    const moduleRef = await Test.createTestingModule({
      providers: [
        WhatsappLaneIdentityService,
        {
          provide: getRepositoryToken(UserWorkspaceEntity),
          useValue: userWorkspaceRepository,
        },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    service = moduleRef.get(WhatsappLaneIdentityService);
  });

  it('returns the bound userWorkspace without simulation', async () => {
    userWorkspaceRepository.findOne.mockResolvedValue(userWorkspace);

    const identity = await service.resolveRecruiter({
      phoneE164,
      allowSimulation: false,
    });

    expect(identity).toEqual({
      workspaceId,
      userWorkspace,
      simulated: false,
    });
  });

  it('falls back to a workspaceMember phone in simulation mode', async () => {
    userWorkspaceRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(userWorkspace);
    dataSource.query
      .mockResolvedValueOnce([{ id: workspaceId }])
      .mockResolvedValueOnce([{ exists: true }])
      .mockResolvedValueOnce([{ userId: 'user-1' }]);

    const identity = await service.resolveRecruiter({
      phoneE164,
      allowSimulation: true,
    });

    expect(identity).toEqual({
      workspaceId,
      userWorkspace,
      simulated: true,
    });
  });

  it('skips workspaces whose workspaceMember has no phoneNumber column', async () => {
    userWorkspaceRepository.findOne.mockResolvedValue(null);
    dataSource.query
      .mockResolvedValueOnce([{ id: workspaceId }])
      .mockResolvedValueOnce([{ exists: false }]);

    const identity = await service.resolveRecruiter({
      phoneE164,
      allowSimulation: true,
    });

    expect(identity).toBeNull();
    expect(dataSource.query).toHaveBeenCalledTimes(2);
  });

  it('resolves a client contact through its workspaceMember in simulation mode', async () => {
    userWorkspaceRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(userWorkspace);
    dataSource.query
      .mockResolvedValueOnce([{ id: workspaceId }])
      .mockResolvedValueOnce([
        { userId: null, workspaceMemberId: 'member-1' },
      ])
      .mockResolvedValueOnce([{ userId: 'user-1' }]);

    const identity = await service.resolveClient({
      phoneE164,
      allowSimulation: true,
    });

    expect(identity).toEqual({
      workspaceId,
      userWorkspace,
      simulated: true,
    });
  });

  it('does not simulate when simulation is not allowed', async () => {
    userWorkspaceRepository.findOne.mockResolvedValue(null);

    const identity = await service.resolveClient({
      phoneE164,
      allowSimulation: false,
    });

    expect(identity).toBeNull();
    expect(dataSource.query).not.toHaveBeenCalled();
  });
});
