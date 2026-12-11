import { planStandardSkillSync } from 'src/database/commands/upgrade-version-command/common/plan-standard-skill-sync.util';
import { type FlatSkill } from 'src/engine/metadata-modules/flat-skill/types/flat-skill.type';
import {
  RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS,
  STANDARD_SKILL,
} from 'src/engine/workspace-manager/twenty-standard-application/constants/standard-skill.constant';
import { TWENTY_STANDARD_APPLICATION } from 'src/engine/workspace-manager/twenty-standard-application/constants/twenty-standard-applications';

const STANDARD_APPLICATION_IDENTIFIER =
  TWENTY_STANDARD_APPLICATION.universalIdentifier;

const buildSkill = (overrides: Partial<FlatSkill>): FlatSkill =>
  ({
    universalIdentifier: 'skill-a',
    name: 'search',
    label: 'Search',
    description: 'Find things',
    content: 'text',
    applicationUniversalIdentifier: STANDARD_APPLICATION_IDENTIFIER,
    ...overrides,
  }) as FlatSkill;

const toMaps = (skills: FlatSkill[]) => ({
  byUniversalIdentifier: Object.fromEntries(
    skills.map((skill) => [skill.universalIdentifier, skill]),
  ),
});

describe('planStandardSkillSync', () => {
  it('should create a standard skill the workspace does not have', () => {
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([]),
      standardFlatSkillMaps: toMaps([buildSkill({})]),
    });

    expect(plan.skillsToCreate.map((skill) => skill.name)).toEqual(['search']);
    expect(plan.skillsToUpdate).toEqual([]);
    expect(plan.removedSkills).toEqual([]);
  });

  it('should refresh label and description but keep the workspace row identity', () => {
    const existing = buildSkill({
      id: 'row-1',
      label: 'Old',
      description: 'Old description',
    } as Partial<FlatSkill>);
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([existing]),
      standardFlatSkillMaps: toMaps([buildSkill({})]),
    });

    expect(plan.skillsToUpdate).toEqual([
      expect.objectContaining({
        id: 'row-1',
        label: 'Search',
        description: 'Find things',
      }),
    ]);
  });

  it('should leave an up-to-date skill alone', () => {
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([buildSkill({})]),
      standardFlatSkillMaps: toMaps([buildSkill({})]),
    });

    expect(plan).toEqual({
      skillsToCreate: [],
      skillsToUpdate: [],
      removedSkills: [],
    });
  });

  it('should not touch a skill that is not standard', () => {
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([
        buildSkill({ universalIdentifier: 'custom', name: 'mine' }),
      ]),
      standardFlatSkillMaps: toMaps([]),
    });

    expect(plan).toEqual({
      skillsToCreate: [],
      skillsToUpdate: [],
      removedSkills: [],
    });
  });

  it('should remove a retired skill that is still stored in the workspace', () => {
    const retiredIdentifier =
      RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS.linkedinSearch;
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([
        buildSkill({
          universalIdentifier: retiredIdentifier,
          name: 'linkedin-search',
        }),
      ]),
      standardFlatSkillMaps: toMaps([]),
      retiredSkillUniversalIdentifiers: [retiredIdentifier],
    });

    expect(plan.removedSkills.map((skill) => skill.name)).toEqual([
      'linkedin-search',
    ]);
    expect(plan.skillsToCreate).toEqual([]);
    expect(plan.skillsToUpdate).toEqual([]);
  });

  it('should not remove a retired identifier that code still provisions', () => {
    const retiredIdentifier =
      RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS.linkedinSearch;
    const plan = planStandardSkillSync({
      existingFlatSkillMaps: toMaps([
        buildSkill({ universalIdentifier: retiredIdentifier }),
      ]),
      standardFlatSkillMaps: toMaps([
        buildSkill({ universalIdentifier: retiredIdentifier }),
      ]),
      retiredSkillUniversalIdentifiers: [retiredIdentifier],
    });

    expect(plan.removedSkills).toEqual([]);
  });
});

describe('retired standard skills', () => {
  const retiredIdentifiers: string[] = Object.values(
    RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS,
  );
  const liveIdentifiers: string[] = Object.values(STANDARD_SKILL).map(
    ({ universalIdentifier }) => universalIdentifier,
  );

  it('should retire the skills merged into the intent vocabulary', () => {
    expect(retiredIdentifiers).toContain(
      RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS.linkedinSearch,
    );
    expect(retiredIdentifiers).toContain(
      RETIRED_STANDARD_SKILL_UNIVERSAL_IDENTIFIERS.searchPeople,
    );
  });

  it('should not also provision a retired skill', () => {
    expect(
      retiredIdentifiers.filter((id) => liveIdentifiers.includes(id)),
    ).toEqual([]);
  });
});
