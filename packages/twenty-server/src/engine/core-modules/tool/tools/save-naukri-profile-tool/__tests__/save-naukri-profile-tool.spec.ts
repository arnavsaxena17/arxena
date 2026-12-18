import { SaveNaukriProfileTool } from 'src/engine/core-modules/tool/tools/save-naukri-profile-tool/save-naukri-profile-tool';

const draft = (overrides: Record<string, unknown> = {}) => ({
  fullName: 'Asha Rao',
  jobTitle: 'Plant Manager',
  jobCompanyName: 'Acme Foods',
  linkedinUrl: '',
  emailAddress: 'asha@example.com',
  dataSource: 'resdex_naukri',
  uniqueStringKey: 'resdex:1',
  phoneNumber: '+919876543210',
  profileUrl: 'https://resdex.naukri.com/v3/preview?uniqId=abc',
  experience: [{ title: { name: 'Plant Manager' } }],
  education: [],
  ...overrides,
});

const buildTool = ({
  transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]),
  writePeople = jest.fn().mockResolvedValue({
    resultSetId: 'r1',
    written: 1,
    total: 1,
    newRows: 1,
    alreadyOnTab: 0,
    writtenRowIds: ['row-1'],
    createdRowIds: ['row-1'],
    summary: '1 new',
  }),
} = {}) =>
  new SaveNaukriProfileTool(
    { transformCandidatesBatch } as never,
    { writePeople } as never,
  );

const context = { workspaceId: 'ws-1', projectId: 'proj-1' };

describe('SaveNaukriProfileTool', () => {
  it('should transform with the chosen Naukri source and write to the People tab', async () => {
    const transformCandidatesBatch = jest.fn().mockResolvedValue([draft()]);
    const writePeople = jest.fn().mockResolvedValue({
      resultSetId: 'r1',
      written: 1,
      total: 1,
      newRows: 1,
      alreadyOnTab: 0,
      writtenRowIds: ['row-1'],
      createdRowIds: ['row-1'],
      summary: '1 new',
    });
    const tool = buildTool({ transformCandidatesBatch, writePeople });

    const output = await tool.execute(
      {
        dataSource: 'resdex_naukri',
        profiles: [{ jsUserName: 'Asha Rao' }],
      },
      context,
    );

    expect(transformCandidatesBatch).toHaveBeenCalledWith(
      [{ jsUserName: 'Asha Rao' }],
      'resdex_naukri',
      expect.objectContaining({ projectId: 'proj-1', jobName: 'Naukri' }),
    );
    expect(writePeople).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: 'proj-1',
        people: [
          expect.objectContaining({
            name: 'Asha Rao',
            title: 'Plant Manager',
            companyName: 'Acme Foods',
            email: 'asha@example.com',
            otherFields: expect.objectContaining({
              dataSource: 'resdex_naukri',
              phoneNumber: '+919876543210',
              profileUrl: 'https://resdex.naukri.com/v3/preview?uniqId=abc',
            }),
          }),
        ],
      }),
    );
    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({
      newRows: 1,
      alreadyOnTab: 0,
      skipped: 0,
      transformed: 1,
    });
  });

  it('should count profiles the transformer could not name as skipped', async () => {
    const tool = buildTool({
      transformCandidatesBatch: jest
        .fn()
        .mockResolvedValue([draft(), draft({ fullName: '' })]),
    });

    const output = await tool.execute(
      { dataSource: 'hiring_naukri', profiles: [{}, {}] },
      context,
    );

    expect(output.success).toBe(true);
    expect(output.result).toMatchObject({ transformed: 1, skipped: 1 });
  });

  it('should fail when no profile transforms', async () => {
    const writePeople = jest.fn();
    const tool = buildTool({
      transformCandidatesBatch: jest.fn().mockResolvedValue([]),
      writePeople,
    });

    const output = await tool.execute(
      { dataSource: 'rms_naukri', profiles: [{ nope: true }] },
      context,
    );

    expect(output.success).toBe(false);
    expect(writePeople).not.toHaveBeenCalled();
  });

  it('should require a projectId', async () => {
    const tool = buildTool();

    const output = await tool.execute(
      { dataSource: 'resdex_naukri', profiles: [{}] },
      { workspaceId: 'ws-1' },
    );

    expect(output.success).toBe(false);
    expect(output.message).toContain('projectId');
  });

  it('should reject an unknown data source', async () => {
    const tool = buildTool();

    const output = await tool.execute(
      { dataSource: 'linkedin_search', profiles: [{}] },
      context,
    );

    expect(output.success).toBe(false);
  });
});
