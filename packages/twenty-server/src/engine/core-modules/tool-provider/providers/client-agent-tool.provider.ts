import { Inject, Injectable, Optional } from '@nestjs/common';

import { ToolCategory } from 'twenty-shared/ai';

import { CLIENT_AGENT_TOOL_SERVICE_TOKEN } from 'src/engine/core-modules/tool-provider/constants/client-agent-tool-service.token';
import { type ClientAgentToolService } from 'src/engine/core-modules/tool-provider/interfaces/client-agent-tool-service.interface';
import { type GenerateDescriptorOptions } from 'src/engine/core-modules/tool-provider/interfaces/generate-descriptor-options.type';
import { type ToolProviderContext } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider-context.type';
import { type ToolProvider } from 'src/engine/core-modules/tool-provider/interfaces/tool-provider.interface';
import { type ToolDescriptor } from 'src/engine/core-modules/tool-provider/types/tool-descriptor.type';
import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { executeToolFromToolSet } from 'src/engine/core-modules/tool-provider/utils/execute-tool-from-tool-set.util';
import { toolSetToDescriptors } from 'src/engine/core-modules/tool-provider/utils/tool-set-to-descriptors.util';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';

@Injectable()
export class ClientAgentToolProvider implements ToolProvider {
  readonly category = ToolCategory.CLIENT;

  constructor(
    @Optional()
    @Inject(CLIENT_AGENT_TOOL_SERVICE_TOKEN)
    private readonly clientAgentToolService: ClientAgentToolService | null,
  ) {}

  // Tools are looked up by name and both agents have a get_job_status, so each
  // set only exists in its own lane
  async isAvailable(context: ToolProviderContext): Promise<boolean> {
    return this.clientAgentToolService !== null && context.lane === 'client';
  }

  async generateDescriptors(
    context: ToolProviderContext,
    options?: GenerateDescriptorOptions,
  ): Promise<(ToolIndexEntry | ToolDescriptor)[]> {
    if (!this.clientAgentToolService) {
      return [];
    }

    return toolSetToDescriptors(
      this.clientAgentToolService.generateClientAgentTools(context),
      ToolCategory.CLIENT,
      { includeSchemas: options?.includeSchemas ?? true },
    );
  }

  async executeStaticTool(
    toolName: string,
    args: Record<string, unknown>,
    context: ToolProviderContext,
  ): Promise<ToolOutput> {
    if (!this.clientAgentToolService) {
      throw new Error(
        `Client agent tool service is not available (tool: ${toolName})`,
      );
    }

    return executeToolFromToolSet(
      this.clientAgentToolService.generateClientAgentTools(context),
      toolName,
      args,
      ToolCategory.CLIENT,
    );
  }
}
