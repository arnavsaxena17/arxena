import { type ModelMessage } from 'ai';

import { loadSkillInputSchema } from 'src/engine/core-modules/tool-provider/tools/load-skill.tool';
import { type SkillService } from 'src/engine/metadata-modules/skill/skill.service';
import { selectSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/select-skill-sections.util';
import { resolveSkillSections } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

// The core tool set registers load_skills under this name
const LOAD_SKILLS_TOOL_KEY = 'loadSkills';

// The skills a saved run loaded itself. Its history keeps the calls but clips
// their results, so a resumed run would work without the instructions.
// Returns their current text for the system prompt, once per skill.
export const restoreLoadedSkills = async ({
  messages,
  skillService,
  workspaceId,
}: {
  messages: ModelMessage[];
  skillService: Pick<SkillService, 'findFlatSkillsByNames'>;
  workspaceId: string;
}): Promise<string> => {
  // undefined: the whole skill
  const sectionsBySkill = new Map<string, string[] | undefined>();

  for (const message of messages) {
    if (message.role !== 'assistant' || typeof message.content === 'string') {
      continue;
    }

    for (const part of message.content) {
      if (part.type !== 'tool-call' || part.toolName !== LOAD_SKILLS_TOOL_KEY) {
        continue;
      }

      const parsed = loadSkillInputSchema.safeParse(part.input);

      for (const name of parsed.success ? parsed.data.skillNames : []) {
        const sections = resolveSkillSections(name, parsed.data?.sections);
        const earlier = sectionsBySkill.get(name);

        sectionsBySkill.set(
          name,
          sections === undefined ||
            (sectionsBySkill.has(name) && earlier === undefined)
            ? undefined
            : [...new Set([...(earlier ?? []), ...sections])],
        );
      }
    }
  }

  const skills = await Promise.all(
    [...sectionsBySkill].map(async ([name, sections]) =>
      (await skillService.findFlatSkillsByNames([name], workspaceId)).map(
        ({ label, content }) =>
          `## ${label}\n\n${selectSkillSections(content, sections).content}`,
      ),
    ),
  );

  return skills.flat().join('\n\n');
};
