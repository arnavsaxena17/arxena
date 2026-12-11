import { isDefined } from 'twenty-shared/utils';

import { type FlatSkill } from 'src/engine/metadata-modules/flat-skill/types/flat-skill.type';

type SkillMapsByUniversalIdentifier = {
  byUniversalIdentifier: Record<string, FlatSkill | undefined>;
};

// Standard skills missing from a workspace are created; present ones are
// refreshed only when their name, text, label or description differ from the code.
// Skills whose universal identifier is retired are deleted from the workspace.
export const planStandardSkillSync = ({
  existingFlatSkillMaps,
  standardFlatSkillMaps,
  retiredSkillUniversalIdentifiers = [],
}: {
  existingFlatSkillMaps: SkillMapsByUniversalIdentifier;
  standardFlatSkillMaps: SkillMapsByUniversalIdentifier;
  retiredSkillUniversalIdentifiers?: string[];
}): {
  skillsToCreate: FlatSkill[];
  skillsToUpdate: FlatSkill[];
  removedSkills: FlatSkill[];
} => {
  const skillsToCreate: FlatSkill[] = [];
  const skillsToUpdate: FlatSkill[] = [];
  const removedSkills: FlatSkill[] = [];

  const retiredIdentifiers = new Set(retiredSkillUniversalIdentifiers);

  for (const standardSkill of Object.values(
    standardFlatSkillMaps.byUniversalIdentifier,
  ).filter(isDefined)) {
    const existingSkill =
      existingFlatSkillMaps.byUniversalIdentifier[
        standardSkill.universalIdentifier
      ];

    if (!isDefined(existingSkill)) {
      skillsToCreate.push(standardSkill);
      continue;
    }

    if (
      existingSkill.name !== standardSkill.name ||
      existingSkill.content !== standardSkill.content ||
      existingSkill.description !== standardSkill.description ||
      existingSkill.label !== standardSkill.label
    ) {
      skillsToUpdate.push({
        ...existingSkill,
        name: standardSkill.name,
        content: standardSkill.content,
        description: standardSkill.description,
        label: standardSkill.label,
      });
    }
  }

  // A retired identifier that is still provisioned by code must not be deleted.
  for (const retiredIdentifier of retiredIdentifiers) {
    if (
      isDefined(
        standardFlatSkillMaps.byUniversalIdentifier[retiredIdentifier],
      )
    ) {
      continue;
    }

    const existingSkill =
      existingFlatSkillMaps.byUniversalIdentifier[retiredIdentifier];

    if (isDefined(existingSkill)) {
      removedSkills.push(existingSkill);
    }
  }

  return { skillsToCreate, skillsToUpdate, removedSkills };
};
