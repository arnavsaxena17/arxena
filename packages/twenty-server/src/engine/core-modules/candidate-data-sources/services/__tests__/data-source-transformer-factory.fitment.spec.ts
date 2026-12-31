import { DataSourceTransformerFactoryService } from 'src/engine/core-modules/candidate-data-sources/services/data-source-transformer-factory.service';
import { LinkedInSearchTransformerService } from 'src/engine/core-modules/candidate-data-sources/services/data-sources/linkedin-search-transformer.service';
import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';

describe('DataSourceTransformerFactoryService fitment carry-over', () => {
  const transformer = new LinkedInSearchTransformerService(
    new DataProcessingUtils(),
  );
  const avatarStorage = {
    ingestUserProfileImages: jest.fn(async (draft: unknown) => draft),
  };
  // Positional constructor: linkedinSearchTransformer is 12th, the avatar
  // storage 15th. The other transformers are unused by this test.
  const factory = new DataSourceTransformerFactoryService(
    ...(Array(11).fill(undefined) as never[]),
    transformer,
    undefined as never,
    undefined as never,
    avatarStorage as never,
  );

  const context = {
    projectId: 'project-1',
    jobName: 'Head - Operations',
    userId: 'user-1',
    timestamp: new Date().toISOString(),
  };

  const hit = {
    name: 'Rahul Sharma',
    public_identifier: 'rahul-sharma',
    headline: 'Head of Operations at Modern Insulators',
    location: 'Abu Road',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should keep the fitment the sourcing run scored on the tab', async () => {
    const [draft] = await factory.transformCandidatesBatch(
      [
        {
          ...hit,
          fitmentOutcome: 'pass',
          fitmentScore: 82,
          fitmentReason: 'Kiln operations, 18 years',
        },
      ],
      'linkedin_search',
      context,
    );

    expect(draft).toMatchObject({
      fitmentOutcome: 'pass',
      fitmentScore: 82,
      fitmentReason: 'Kiln operations, 18 years',
    });
  });

  it('should not add fitment keys for an unscored row', async () => {
    const [draft] = await factory.transformCandidatesBatch(
      [hit],
      'linkedin_search',
      context,
    );

    expect(draft).not.toHaveProperty('fitmentOutcome');
    expect(draft).not.toHaveProperty('fitmentScore');
    expect(draft).not.toHaveProperty('fitmentReason');
  });

  it('should store no photo when the people are only looked at', async () => {
    const drafts = await factory.transformCandidatesBatch(
      [hit],
      'linkedin_search',
      context,
      false,
    );

    expect(drafts).toHaveLength(1);
    expect(avatarStorage.ingestUserProfileImages).not.toHaveBeenCalled();
  });
});
