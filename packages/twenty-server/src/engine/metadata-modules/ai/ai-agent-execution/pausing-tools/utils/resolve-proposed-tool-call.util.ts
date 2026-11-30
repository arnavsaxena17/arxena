import { isNonEmptyString } from '@sniptt/guards';
import {
  type ProposeToolCallToolInput,
  type ProposedToolCall,
} from 'twenty-shared/ai';
import { isDefined, isNonEmptyArray, isPlainObject } from 'twenty-shared/utils';

import { type ToolIndexEntry } from 'src/engine/core-modules/tool-provider/types/tool-index-entry.type';
import { type ProposedToolCallResolution } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/types/proposed-tool-call-resolution.type';
import { type PausingToolCompletionContext } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/types/pausing-tool-completion-context.type';
import { buildEmailProposal } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/build-email-proposal.util';
import { readRecordFieldValues } from 'src/engine/metadata-modules/ai/ai-agent-execution/pausing-tools/utils/read-record-field-values.util';

// The template a tool is reviewed with, keyed by tool name. Tools not listed
// fall back to `generic`, which still shows the summary and arguments
const TOOL_APPROVAL_TEMPLATES: ReadonlyMap<
  string,
  ProposedToolCall['template']
> = new Map([
  ['send_email', 'email'],
  ['reply_email', 'email'],
  ['send_files', 'email'],
]);

const resolveRecordProposal = async ({
  baseProposal,
  template,
  toolIndexEntry,
  executeTool,
}: {
  baseProposal: Omit<ProposedToolCall, 'template'>;
  template: 'recordCreate' | 'recordUpdate' | 'recordDelete';
  toolIndexEntry: ToolIndexEntry;
  executeTool: PausingToolCompletionContext['executeTool'];
}): Promise<ProposedToolCallResolution> => {
  const { executionRef } = toolIndexEntry;

  if (executionRef.kind !== 'database_crud') {
    return { proposal: { ...baseProposal, template: 'generic' } };
  }

  const { objectNameSingular } = executionRef;

  if (template === 'recordCreate') {
    return { proposal: { ...baseProposal, template, objectNameSingular } };
  }

  const recordId = baseProposal.arguments.id;

  if (!isNonEmptyString(recordId)) {
    return { error: 'arguments.id must be the id of the record.' };
  }

  const changedFieldNames = Object.keys(baseProposal.arguments).filter(
    (fieldName) => fieldName !== 'id',
  );

  if (template === 'recordUpdate' && changedFieldNames.length === 0) {
    return { error: 'Propose at least one field to change.' };
  }

  // A deletion has no fields to compare, so its record's last update stands for
  // its content
  const currentRecord = await readRecordFieldValues({
    executeTool,
    objectNameSingular,
    recordId,
    fieldNames: template === 'recordUpdate' ? changedFieldNames : ['updatedAt'],
  });

  if (!currentRecord.isFound) {
    return { error: currentRecord.error };
  }

  return {
    proposal: {
      ...baseProposal,
      template,
      objectNameSingular,
      recordId,
      currentValues: currentRecord.values,
    },
  };
};

// findTool only returns tools the proposer could call itself, so nothing
// outside its reach is proposed
export const resolveProposedToolCall = async ({
  input,
  findTool,
  executeTool,
}: {
  input: ProposeToolCallToolInput;
  findTool: (toolName: string) => Promise<ToolIndexEntry | undefined>;
  executeTool: PausingToolCompletionContext['executeTool'];
}): Promise<ProposedToolCallResolution> => {
  const { toolName, summary } = input;
  const toolIndexEntry = await findTool(toolName);

  if (!isDefined(toolIndexEntry)) {
    return {
      error: `Tool "${toolName}" is not available here. Propose a tool you could call yourself.`,
    };
  }

  const template = TOOL_APPROVAL_TEMPLATES.get(toolName) ?? 'generic';
  const baseProposal = {
    toolName,
    toolLabel: toolIndexEntry.label,
    summary,
    arguments: input.arguments,
  };

  switch (template) {
    case 'email':
      return buildEmailProposal(baseProposal);
    case 'recordCreate':
    case 'recordUpdate':
    case 'recordDelete':
      return resolveRecordProposal({
        baseProposal,
        template,
        toolIndexEntry,
        executeTool,
      });
    default:
      return {
        proposal: {
          ...baseProposal,
          template: 'generic',
          ...(toolIndexEntry.executionRef.kind === 'database_crud'
            ? {
                objectNameSingular:
                  toolIndexEntry.executionRef.objectNameSingular,
              }
            : {}),
        },
      };
  }
};

export const readProposalFromPendingOutput = (
  pendingToolOutput: unknown,
): ProposedToolCall | undefined => {
  const proposal =
    isPlainObject(pendingToolOutput) && isPlainObject(pendingToolOutput.result)
      ? pendingToolOutput.result.proposal
      : undefined;

  return isPlainObject(proposal) ? (proposal as ProposedToolCall) : undefined;
};

export const isProposalAlternative = (
  proposal: ProposedToolCall,
  toolName: string,
): boolean =>
  toolName === proposal.toolName ||
  (isNonEmptyArray(proposal.alternativeToolNames)
    ? proposal.alternativeToolNames.includes(toolName)
    : false);
