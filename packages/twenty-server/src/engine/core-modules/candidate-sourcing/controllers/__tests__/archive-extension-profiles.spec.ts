import { CandidateSourcingController } from 'src/engine/core-modules/candidate-sourcing/controllers/candidate-sourcing.controller';

const buildController = () => {
  const archive = jest.fn().mockResolvedValue(null);
  const processContactData = jest.fn().mockResolvedValue(undefined);
  const dependencies = Array.from({ length: 17 }, () => ({}));

  dependencies[1] = {
    getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
  };
  dependencies[2] = { processContactData };

  const controller = new (CandidateSourcingController as unknown as new (
    ...args: unknown[]
  ) => CandidateSourcingController)(...dependencies, { archive });

  return { controller, archive };
};

const profiles = [{ jsUserName: 'Asha Rao', activeDateMillis: 1262304000000 }];

const uploadRequest = (path: string) => ({
  path,
  headers: { authorization: 'Bearer secret-token' },
  // No job: the handler stops right after the archive step
  body: {
    json_data: JSON.stringify(profiles),
    data_source: 'resdex_naukri',
    auth_token: 'secret-token',
  },
});

describe('CandidateSourcingController raw profile archive', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should archive extension profiles without the login token', async () => {
    const { controller, archive } = buildController();

    await controller.uploadProfiles(
      uploadRequest('/candidate-sourcing/upload-profiles'),
    );

    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0][0]).toMatchObject({
      provider: 'chrome-extension',
      endpoint: 'upload-profiles/resdex_naukri',
      workspaceId: 'workspace-1',
      response: profiles,
    });
    expect(JSON.stringify(archive.mock.calls[0][0])).not.toContain(
      'secret-token',
    );
  });

  it('should not archive rows the server already converted', async () => {
    const { controller, archive } = buildController();

    await controller.uploadProfiles(
      uploadRequest('/candidate-sourcing/upload-profiles-to-crm'),
    );

    expect(archive).not.toHaveBeenCalled();
  });

  it('should archive contact details revealed in the extension', async () => {
    const { controller, archive } = buildController();
    const { body, ...request } = uploadRequest(
      '/candidate-sourcing/update-contact',
    );

    await controller.updateContact({ ...request, body });

    expect(archive.mock.calls[0][0]).toMatchObject({
      endpoint: 'update-contact/resdex_naukri',
      response: body.json_data,
    });
    expect(JSON.stringify(archive.mock.calls[0][0])).not.toContain(
      'secret-token',
    );
  });
});
