import { Inject, Injectable, Optional } from '@nestjs/common';

import { ToolCategory } from 'twenty-shared/ai';

import { RECRUITER_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-service.token';
import { type GenerateDescriptorOptions } from 'src/engine/core-modules/tool-provider/interfaces/generate-descriptor-options.type';
import { type RecruiterAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/recruiter-agent-tool-service.interface';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolProvider } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider.interface';
import { type ToolDescriptor } from 'src/engine/core-modules/tool-provider/types/tool-descriptor.type';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { executeToolFromToolSet } from 'src/engine/core-modules/tool-provider/utils/execute-tool-from-tool-set.util';
import { toolSetToDescriptors } from 'src/engine/core-modules/tool-provider/utils/tool-set-to-descriptors.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

@Injectable()
export class RecruiterAgentToolProvider implements ToolProvider {
  readonly category = ToolCategory.RECRUITER;

  constructor(
    @Optional()
    @Inject(RECRUITER_AGENT_TOOL_SERVICE_TOKEN)
    private readonly recruiterAgentToolService: RecruiterAgentToolService | null,
  ) {}

  // Never in the client lane: a tool found by name there would answer with
  // recruiter data
  async isAvailable(context: ToolProviderContext): Promise<boolean> {
    return this.recruiterAgentToolService !== null && context.lane !== 'client';
  }

  async generateDescriptors(
    context: ToolProviderContext,
    options?: GenerateDescriptorOptions,
  ): Promise<(ToolIndexEntry | ToolDescriptor)[]> {
    if (!this.recruiterAgentToolService) {
      return [];
    }

    return toolSetToDescriptors(
      this.recruiterAgentToolService.generateRecruiterAgentTools(context),
      ToolCategory.RECRUITER,
      { includeSchemas: options?.includeSchemas ?? true },
    );
  }

  async executeStaticTool(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolProviderContext,
  ): Promise<ToolOutput> {
    if (!this.recruiterAgentToolService) {
      throw new Error(
        `Recruiter agent tool service is not available (tool: ${toolName})`,
      );
    }

    return executeToolFromToolSet(
      this.recruiterAgentToolService.generateRecruiterAgentTools(context),
      toolName,
      args,
      ToolCategory.RECRUITER,
    );
  }
}
