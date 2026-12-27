import {
  ALL_SEARCH_TOOLS_ENABLED,
  filterSearchSkillContent,
  getDisabledSearchToolNames,
  type SearchToolsConfig,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';
import { buildRoutingLines } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/build-routing-lines.util';
import { selectSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/select-skill-sections.util';
import {
  getSkillContent,
  getSkillFragment,
  getSkillFrontMatter,
  isSubagentOnlySkill,
  listSubagentOnlySkillNames,
  listPlaybookNames,
  listRoutedSkillNames,
} from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

const PROVIDER_FILTERED_SKILL_NAMES = [
  'sourcing',
  'org-structure-insights',
] as const;

const ALL_DISABLED: SearchToolsConfig = Object.fromEntries(
  Object.keys(ALL_SEARCH_TOOLS_ENABLED).map((key) => [key, false]),
) as SearchToolsConfig;

describe('skill library', () => {
  it('should expose every skill that has front matter by name', () => {
    expect(listRoutedSkillNames().sort()).toEqual([
      'ai-filter-enrich',
      'candidate-documents',
      'dashboard-building',
      'data-manipulation',
      'documents',
      'hiring-funnel',
      'job-posting',
      'metadata-building',
      'org-structure-insights',
      'outreach',
      'recruiting-lifecycle',
      'service-agreement',
      'setup',
      'sourcing',
      'spreadsheet-import',
      'validate-profiles',
      'view-building',
      'view-filters-and-sorts',
      'workflow-building',
    ]);
  });

  it('should include resolve_company_from_raw_name in the sourcing skill', () => {
    expect(getSkillContent('sourcing')).toContain(
      'resolve_company_from_raw_name',
    );
  });

  it('should strip every provider marker when all providers are disabled', () => {
    for (const skillName of PROVIDER_FILTERED_SKILL_NAMES) {
      const filtered = filterSearchSkillContent(
        getSkillContent(skillName),
        ALL_DISABLED,
      );

      expect(filtered).not.toMatch(/<!-- [a-z0-9-]+:(start|end) -->/);
    }
  });

  it('should leave no provider marker when every provider is enabled', () => {
    for (const skillName of PROVIDER_FILTERED_SKILL_NAMES) {
      const filtered = filterSearchSkillContent(
        getSkillContent(skillName),
        ALL_SEARCH_TOOLS_ENABLED,
      );

      expect(filtered).not.toMatch(/<!-- [a-z0-9-]+:(start|end) -->/);
    }
  });

  it('should keep the section markers the section splitter reads', () => {
    const filtered = filterSearchSkillContent(
      getSkillContent('sourcing'),
      ALL_SEARCH_TOOLS_ENABLED,
    );

    expect(
      selectSkillSections(filtered).availableSections.length,
    ).toBeGreaterThan(0);
  });

  it.each(Object.keys(ALL_SEARCH_TOOLS_ENABLED))(
    'should not name a switched-off tool when %s is disabled',
    (flag) => {
      const config = { ...ALL_SEARCH_TOOLS_ENABLED, [flag]: false };
      const filtered = filterSearchSkillContent(
        PROVIDER_FILTERED_SKILL_NAMES.map(getSkillContent).join('\n'),
        config,
      );

      for (const toolName of getDisabledSearchToolNames(config)) {
        expect(filtered).not.toContain(toolName);
      }
    },
  );

  // Only the switches whose provider the skills still describe
  it.each([
    'isSearchBrightDataEnabled',
    'isSearchSerpEnabled',
    'isSearchExaEnabled',
  ])('should change the skill text when %s is disabled', (flag) => {
    const content =
      PROVIDER_FILTERED_SKILL_NAMES.map(getSkillContent).join('\n');
    const filtered = filterSearchSkillContent(content, {
      ...ALL_SEARCH_TOOLS_ENABLED,
      [flag]: false,
    });

    expect(filtered).not.toEqual(
      filterSearchSkillContent(content, ALL_SEARCH_TOOLS_ENABLED),
    );
  });
});

describe('selectSkillSections', () => {
  it('should leave a skill without sections unchanged', () => {
    const outreachContent = getSkillContent('outreach');

    expect(selectSkillSections(outreachContent, ['people']).content).toBe(
      outreachContent,
    );
  });
});

describe('sourcing skill', () => {
  const full = getSkillContent('sourcing');
  it('should include source and scoring guidance in the full skill', () => {
    expect(full).toContain('## Choose the source');
    expect(full).toContain('## Source: Naukri');
    expect(full).toContain('## Scoring');
    expect(full).toContain('Unknown is not a pass for a must-have');
  });

  it('should load the old name of the skill', () => {
    expect(getSkillContent('search')).toBe(getSkillContent('sourcing'));
    expect(getSkillFrontMatter('search')).toBe(getSkillFrontMatter('sourcing'));
  });
});

describe('skill front matter and playbooks', () => {
  // Raised from 1_500 for the shortlist section in hiring-funnel: the
  // deliverable the recruiting flow exists to produce had no instructions.
  // Raised to 2_600 for the fitment-movement section: what to do when a
  // candidate is promoted, demoted or closed by a re-score.
  const PLAYBOOK_TOKEN_BUDGET = 3_000;

  it.each(listRoutedSkillNames())(
    'should give %s a description and at least one route',
    (skillName) => {
      const frontMatter = getSkillFrontMatter(skillName);

      expect(frontMatter?.description.trim()).not.toBe('');
      expect(frontMatter?.routes.length).toBeGreaterThan(0);
    },
  );

  it('should not leak front matter or unresolved includes into any skill', () => {
    for (const skillName of listRoutedSkillNames()) {
      const content = getSkillContent(skillName);

      expect(content.startsWith('---')).toBe(false);
      expect(content).not.toContain('{{include');
    }
  });

  it('should auto-register playbook files with front matter', () => {
    expect(listPlaybookNames()).toEqual([
      'candidate-documents',
      'documents',
      'hiring-funnel',
      'job-posting',
      'recruiting-lifecycle',
      'service-agreement',
      'validate-profiles',
    ]);
    expect(listRoutedSkillNames()).toContain('validate-profiles');
    expect(listRoutedSkillNames()).not.toContain('find-people-by-company');
  });

  it('should keep every playbook short', () => {
    for (const playbookName of listPlaybookNames()) {
      expect(
        Math.ceil(getSkillContent(playbookName).length / 4),
      ).toBeLessThanOrEqual(PLAYBOOK_TOKEN_BUDGET);
    }
  });

  it('should write one routing line per route, ordered by priority', () => {
    const lines = buildRoutingLines().split('\n');
    const routeCount = listRoutedSkillNames()
      .filter((skillName) => !isSubagentOnlySkill(skillName))
      .reduce(
        (total, skillName) =>
          total + (getSkillFrontMatter(skillName)?.routes.length ?? 0),
        0,
      );

    expect(lines).toHaveLength(routeCount);
    expect(lines[0]).toContain('load_skills(["setup"])');
    expect(lines.join('\n')).not.toContain('find-people-by-company');
  });

  it('should leave subagent-only skills out of the main agent routing', () => {
    const lines = buildRoutingLines();

    expect(listSubagentOnlySkillNames().sort()).toEqual([
      'ai-filter-enrich',
      'sourcing',
      'validate-profiles',
    ]);
    expect(lines).not.toContain('load_skills(["sourcing"])');
    expect(lines).not.toContain('load_skills(["ai-filter-enrich"])');
    expect(lines).not.toContain('load_skills(["validate-profiles"])');
  });

  it('should add a surface suffix at the {suffix} marker or at the end', () => {
    const lines = buildRoutingLines({
      routingLineSuffixes: {
        'org-structure-insights': ' SUFFIX-A.',
        outreach: ' SUFFIX-B.',
      },
    });

    expect(lines).toContain(
      '. SUFFIX-A. Keep LinkedIn sourcing on `sourcing`.',
    );
    expect(lines).toContain('. SUFFIX-B.');
  });

  it('should include extra skills in a load call', () => {
    expect(
      buildRoutingLines({
        extraSkillNames: { outreach: ['workflow-building'] },
      }),
    ).toContain('load_skills(["outreach", "workflow-building"])');
  });

  it('should resolve a shared fragment into every skill that includes it', () => {
    expect(getSkillContent('sourcing')).toContain(
      getSkillFragment('boolean-title-strings'),
    );
    expect(getSkillContent('validate-profiles')).toContain(
      getSkillFragment('worthiness-gates'),
    );
  });
});
