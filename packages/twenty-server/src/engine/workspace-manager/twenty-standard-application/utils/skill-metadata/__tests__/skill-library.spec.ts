import {
  ALL_SEARCH_TOOLS_ENABLED,
  filterSearchSkillContent,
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
  resolveSkillSections,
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
      'metadata-building',
      'offer-letters',
      'org-structure-insights',
      'outreach',
      'recruiting-lifecycle',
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
    'should change the skill text when %s is disabled',
    (flag) => {
      const content =
        PROVIDER_FILTERED_SKILL_NAMES.map(getSkillContent).join('\n');
      const filtered = filterSearchSkillContent(content, {
        ...ALL_SEARCH_TOOLS_ENABLED,
        [flag]: false,
      });

      expect(filtered).not.toEqual(
        filterSearchSkillContent(content, ALL_SEARCH_TOOLS_ENABLED),
      );
    },
  );
});

describe('selectSkillSections', () => {
  const searchContent = getSkillContent('sourcing');

  it('should list the sections of the sourcing skill', () => {
    expect(selectSkillSections(searchContent).availableSections).toEqual(
      getSkillFrontMatter('sourcing')?.parts,
    );
  });

  it('should return the whole skill when no sections are requested', () => {
    expect(selectSkillSections(searchContent).content).toBe(searchContent);
  });

  it('should return only the head and the requested section', () => {
    const { content } = selectSkillSections(searchContent, ['people']);

    expect(content).toContain('# Sourcing Skill');
    expect(content).toContain('## People');
    expect(content).not.toContain('## Companies');
    expect(content).not.toContain('## Places on a map');
    expect(content).toContain(
      'Not loaded: companies, naukri, industry-search, industry-labels, requirements, scoring, rubrics, query-planning',
    );
    expect(content.length).toBeLessThan(searchContent.length);
  });

  it('should report sections that do not exist', () => {
    const { unknownSections } = selectSkillSections(searchContent, [
      'people',
      'nope',
    ]);

    expect(unknownSections).toEqual(['nope']);
  });

  it('should leave a skill without sections unchanged', () => {
    const outreachContent = getSkillContent('outreach');

    expect(selectSkillSections(outreachContent, ['people']).content).toBe(
      outreachContent,
    );
  });
});

describe('sourcing skill section sizes', () => {
  const full = getSkillContent('sourcing');
  // What a load_skills call returns once the required sections are added
  const tokens = (sections: string[]) =>
    Math.ceil(
      selectSkillSections(full, resolveSkillSections('sourcing', sections))
        .content.length / 4,
    );

  // A bundle is re-sent on every model step after it is loaded, so each route
  // has its own budget and must stay far cheaper than the whole skill. Raised
  // for the coverage contract: exhaustive vs best effort, the run cap and the
  // query frontier.
  it.each([
    // people holds the job title search and the people-by-company steps
    [['people'], 6_750],
    [['companies'], 6_650],
    [['query-planning'], 5_400],
  ])('should keep the bundle for %j under %i tokens', (sections, budget) => {
    expect(tokens(sections)).toBeLessThanOrEqual(budget);
  });

  it('should load the default sections when none are requested', () => {
    expect(resolveSkillSections('sourcing')).toEqual([
      'people',
      'companies',
      'naukri',
    ]);
  });

  it('should load the old name of the skill', () => {
    expect(getSkillContent('search')).toBe(getSkillContent('sourcing'));
    expect(getSkillFrontMatter('search')).toBe(getSkillFrontMatter('sourcing'));
  });

  it('should keep the shared fitment text in the scoring bundle', () => {
    expect(
      selectSkillSections(full, resolveSkillSections('sourcing', ['scoring']))
        .content,
    ).toContain(getSkillFragment('fitment-rules'));
  });
});

describe('skill front matter and playbooks', () => {
  // Raised from 1_500 for the shortlist section in hiring-funnel: the
  // deliverable the recruiting flow exists to produce had no instructions.
  // Raised to 2_600 for the fitment-movement section: what to do when a
  // candidate is promoted, demoted or closed by a re-score.
  const PLAYBOOK_TOKEN_BUDGET = 2_600;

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
      'offer-letters',
      'recruiting-lifecycle',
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
    const sentence = 'Evidence comes in levels, cheapest first:';

    expect(getSkillContent('sourcing')).toContain(sentence);
    expect(getSkillContent('sourcing').split(sentence).length - 1).toBe(2);
  });
});
