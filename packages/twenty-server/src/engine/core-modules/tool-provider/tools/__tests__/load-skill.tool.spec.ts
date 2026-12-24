import {
  getSkillContent,
  getSkillFrontMatter,
} from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

import { type FlatSkill } from 'src/engine/metadata-modules/flat-skill/types/flat-skill.type';
import {
  createLinkedinChannelSkillNote,
  createLoadSkillTool,
} from 'src/engine/core-modules/tool-provider/tools/load-skill.tool';

const searchSkill = {
  name: 'sourcing',
  label: 'Sourcing',
  content: getSkillContent('sourcing'),
} as FlatSkill;

const buildTool = () =>
  createLoadSkillTool(
    async (names) =>
      names.includes('sourcing') || names.includes('search')
        ? [searchSkill]
        : [],
    async () => ['sourcing'],
  );

describe('load_skills', () => {
  it('should point a subagent-only skill at run_subagent when the main agent cannot load it', async () => {
    const tool = createLoadSkillTool(
      async () => [],
      async () => ['computer'],
    );

    const result = await tool.execute({
      skillNames: ['sourcing'],
      sections: ['naukri'],
    });

    expect(result.skills).toEqual([]);
    expect(result.message).toContain('Available skills: computer.');
    expect(result.message).toContain(
      'sourcing only loads inside a subagent: call `run_subagent`',
    );
  });

  it('should not add the subagent note when the skill loads', async () => {
    const result = await buildTool().execute({ skillNames: ['sourcing'] });

    expect(result.message).not.toContain('run_subagent');
  });

  it('should load the default sections when no sections are requested', async () => {
    const result = await buildTool().execute({ skillNames: ['search'] });

    expect(result.skills[0].content).toContain('# Sourcing Skill');
    expect(result.skills[0].content).toContain('## Scoring');
    expect(result.skills[0].content).not.toContain('## Source:');
    expect(result.skills[0].availableSections).toEqual(
      getSkillFrontMatter('sourcing')?.parts,
    );
  });

  it.each([
    ['naukri', '## Source: Naukri'],
    ['linkedin', '## Source: LinkedIn'],
    ['harvest', '## Source: Harvest'],
    ['bright-data', '## Source: Bright Data'],
    ['web', '## Source: Google'],
  ])('should add only the %s section', async (section, heading) => {
    const result = await buildTool().execute({
      skillNames: ['sourcing'],
      sections: [section],
    });
    const { content } = result.skills[0];

    expect(content).toContain('# Sourcing Skill');
    expect(content).toContain(heading);
    expect(content.match(/^## Source:/gm)).toHaveLength(1);
  });

  it('should name sections that do not exist', async () => {
    const result = await buildTool().execute({
      skillNames: ['search'],
      sections: ['linkedin', 'nope'],
    });

    expect(result.message).toContain('Unknown sections: nope');
  });

  it('appends the LinkedIn status only for sourcing and outreach', async () => {
    const resolveNote = jest.fn().mockResolvedValue('LinkedIn: connected');
    const tool = createLoadSkillTool(
      async (names) =>
        names.map(
          (name) =>
            ({
              name,
              label: name,
              content: `${name} body`,
            }) as FlatSkill,
        ),
      async () => ['sourcing', 'outreach', 'crm'],
      createLinkedinChannelSkillNote(resolveNote),
    );

    const result = await tool.execute({
      skillNames: ['sourcing', 'crm'],
    });

    expect(resolveNote).toHaveBeenCalledTimes(1);
    expect(result.skills[0].content).toContain('LinkedIn: connected');
    expect(result.skills[1].content).toBe('crm body');
  });
});
