import { getSkillContent } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

import { loadStandardSkillContent } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/load-standard-skill-content.util';

describe('loadStandardSkillContent', () => {
  it('concatenates sourcing skill parts in order', () => {
    const content = loadStandardSkillContent('sourcing');

    expect(content).toContain('# Sourcing Skill');
    expect(content).toContain('## Companies');
    expect(content).toContain('## People');
    expect(content).toContain('## People by company');
    expect(content).toContain('## Places on a map');
    expect(content).toContain('app_plan_local_business_city_coverage');
    expect(content).toContain('resolve_company_from_raw_name');
    expect(content).toBe(getSkillContent('sourcing'));
    expect(loadStandardSkillContent('search')).toBe(content);
    expect(content.indexOf('## Companies')).toBeLessThan(
      content.indexOf('## People'),
    );
    expect(content.indexOf('## People')).toBeLessThan(
      content.indexOf('## People by company'),
    );
  });

  it('loads org-structure-insights from a single markdown file', () => {
    const content = loadStandardSkillContent('org-structure-insights');

    expect(content).toContain('# Org Structure Insights Skill');
    expect(content).toContain('highlight_org_chart');
    expect(content).toContain('Canvas search');
  });

  it('preserves Apollo marker comments for runtime filtering', () => {
    const content = loadStandardSkillContent('sourcing');

    expect(content).toContain(
      '<!-- search-apollo-companies-provider-row:start -->',
    );
    expect(content).toContain(
      '<!-- search-apollo-people-provider-row:start -->',
    );
  });
});
