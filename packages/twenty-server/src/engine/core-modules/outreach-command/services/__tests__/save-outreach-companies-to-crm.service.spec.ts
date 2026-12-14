import { SaveOutreachCompaniesToCrmService } from 'src/engine/core-modules/outreach-command/services/save-outreach-companies-to-crm.service';

const WORKSPACE_ID = 'workspace-1';
const PROJECT_ID = 'project-1';

const buildService = ({
  companies = [],
  created = 1,
}: {
  companies?: Array<Record<string, unknown>>;
  created?: number;
}) => {
  const upsertCompaniesService = {
    execute: jest.fn(
      async ({ input }: { input: { companies: Array<{ name: string }> } }) => ({
        success: true,
        created,
        updated: created > 0 ? 0 : 1,
        skipped: 0,
        projectId: PROJECT_ID,
        companyIds: [`crm-${input.companies[0].name}`],
      }),
    ),
  };
  const service = new SaveOutreachCompaniesToCrmService(
    { get: jest.fn().mockResolvedValue({ companies }) } as never,
    upsertCompaniesService as never,
  );

  return { service, upsertCompaniesService };
};

const company = (overrides: Record<string, unknown> = {}) => ({
  id: 'c1',
  name: 'Acme',
  domain: 'acme.com',
  industry: 'Software',
  ...overrides,
});

describe('SaveOutreachCompaniesToCrmService', () => {
  it('should save every company on the tab when no ids are passed', async () => {
    const { service, upsertCompaniesService } = buildService({
      companies: [company(), company({ id: 'c2', name: 'Globex' })],
    });

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID },
    });

    expect(result.success).toBe(true);
    expect(result.companies).toEqual({ created: 2, matched: 0, skipped: 0 });
    expect(result.crmCompanyIdByEphemeralId).toEqual({
      c1: 'crm-Acme',
      c2: 'crm-Globex',
    });
    expect(upsertCompaniesService.execute).toHaveBeenCalledTimes(2);
  });

  it('should only save the selected ids', async () => {
    const { service, upsertCompaniesService } = buildService({
      companies: [company(), company({ id: 'c2', name: 'Globex' })],
    });

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID, companyIds: ['c2'] },
    });

    expect(result.companies.created).toBe(1);
    expect(result.crmCompanyIdByEphemeralId).toEqual({ c2: 'crm-Globex' });
    expect(upsertCompaniesService.execute).toHaveBeenCalledTimes(1);
  });

  it('should pass the tab linkedinUrl through to the upsert', async () => {
    const { service, upsertCompaniesService } = buildService({
      companies: [
        company({
          otherFields: { linkedinUrl: 'https://linkedin.com/company/acme' },
        }),
      ],
    });

    await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID },
    });

    expect(upsertCompaniesService.execute).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      input: {
        projectId: PROJECT_ID,
        companies: [
          {
            name: 'Acme',
            website: 'acme.com',
            industry: 'Software',
            linkedinUrl: 'https://linkedin.com/company/acme',
          },
        ],
      },
    });
  });

  it('should count a company already in the CRM as matched', async () => {
    const { service } = buildService({ companies: [company()], created: 0 });

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID },
    });

    expect(result.companies).toEqual({ created: 0, matched: 1, skipped: 0 });
  });

  it('should skip a company the upsert could not save', async () => {
    const { service, upsertCompaniesService } = buildService({
      companies: [company()],
    });

    upsertCompaniesService.execute.mockResolvedValue({
      success: false,
      created: 0,
      updated: 0,
      skipped: 0,
      projectId: PROJECT_ID,
      companyIds: [],
    });

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID },
    });

    expect(result.companies).toEqual({ created: 0, matched: 0, skipped: 1 });
    expect(result.crmCompanyIdByEphemeralId).toEqual({});
  });

  it('should fail when the tab holds no matching rows', async () => {
    const { service } = buildService({});

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: PROJECT_ID },
    });

    expect(result.success).toBe(false);
  });

  it('should fail when projectId is missing', async () => {
    const { service } = buildService({ companies: [company()] });

    const result = await service.execute({
      workspaceId: WORKSPACE_ID,
      input: { projectId: '  ' },
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('projectId is required');
  });
});
