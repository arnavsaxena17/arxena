import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';

const buildService = ({
  installed,
  template,
}: {
  installed: boolean;
  template?: { id: string };
}) => {
  const executeGraphQL = jest.fn(async () => ({
    data: { data: { videoInterviewTemplates: { edges: template ? [{ node: template }] : [] } } },
  }));
  const workspaceQueryService = {
    getWorkspaceIdFromToken: jest.fn().mockResolvedValue('workspace-1'),
    isVideoInterviewInstalled: jest.fn().mockResolvedValue(installed),
  };

  return {
    service: new FilterCandidates(
      workspaceQueryService as never,
      { executeGraphQL } as never,
    ),
    executeGraphQL,
  };
};

describe('FilterCandidates.getInterviewByProjectId', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('should skip the query when the video interview app is not installed', async () => {
    const { service, executeGraphQL } = buildService({ installed: false });

    const result = await service.getInterviewByProjectId('project-1', 'token');

    expect(result).toBeUndefined();
    expect(executeGraphQL).not.toHaveBeenCalled();
  });

  it('should return the template when the app is installed', async () => {
    const { service, executeGraphQL } = buildService({
      installed: true,
      template: { id: 'template-1' },
    });

    const result = await service.getInterviewByProjectId('project-1', 'token');

    expect(result).toEqual({ id: 'template-1' });
    expect(executeGraphQL).toHaveBeenCalledTimes(1);
  });
});
