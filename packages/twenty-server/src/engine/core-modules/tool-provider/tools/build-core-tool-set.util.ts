import { type ToolRegistryService } from 'src/engine/core-modules/tool-provider/services/tool-registry.service';
import { type ToolContext } from 'src/engine/core-modules/tool-provider/types/tool-context.type';
import {
  createExecuteToolTool,
  type ToolImageLoader,
} from 'src/engine/core-modules/tool-provider/tools/execute-tool.tool';
import { createLearnToolsTool } from 'src/engine/core-modules/tool-provider/tools/learn-tools.tool';
import {
  createLoadSkillTool,
  type SkillNoteFunction,
} from 'src/engine/core-modules/tool-provider/tools/load-skill.tool';
import { type SkillService } from 'src/engine/metadata-modules/skill/skill.service';

type BuildCoreToolSetArgs = {
  toolRegistry: ToolRegistryService;
  toolContext: ToolContext;
  skillService: Pick<
    SkillService,
    'findFlatSkillsByNames' | 'findAllFlatSkills'
  >;
  workspaceId: string;
  excludeTools: Set<string>;
  skillNote?: SkillNoteFunction;
  // Ask AI compacts and spills large outputs; MCP returns them as-is
  outputOptions?: { compactOutput?: boolean; spillLargeOutput?: boolean };
  // Lets a tool reached through execute_tool (the computer tool) hand its
  // screenshots to the model as image parts
  loadImage?: ToolImageLoader;
};

// The discovery/execution core shared by Ask AI and the MCP endpoint. Callers add
// their own surface-specific tools (MCP annotations, search/fetch, ask_questions, ...).
export const buildCoreToolSet = ({
  toolRegistry,
  toolContext,
  skillService,
  workspaceId,
  excludeTools,
  skillNote,
  outputOptions,
  loadImage,
}: BuildCoreToolSetArgs) => ({
  learnTools: createLearnToolsTool(toolRegistry, toolContext, {
    excludeTools,
    spillLargeOutput: outputOptions?.spillLargeOutput,
  }),
  executeTool: createExecuteToolTool(toolRegistry, toolContext, {
    excludeTools,
    compactOutput: outputOptions?.compactOutput,
    spillLargeOutput: outputOptions?.spillLargeOutput,
    loadImage,
  }),
  loadSkills: createLoadSkillTool(
    (skillNames) => skillService.findFlatSkillsByNames(skillNames, workspaceId),
    async () => {
      const allSkills = await skillService.findAllFlatSkills(workspaceId);

      return allSkills.map((skill) => skill.name);
    },
    skillNote,
  ),
});
