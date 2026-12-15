import { SettingsAgentModelCapabilities } from '@/ai/components/SettingsAgentModelCapabilities';
import { type OutputSchemaField } from '@/ai/constants/OutputFieldTypeOptions';
import { useAiModelOptions } from '@/ai/hooks/useAiModelOptions';
import { agentResponseSchemaToOutputSchema } from '@/ai/utils/agentResponseSchemaToOutputSchema';
import { createDefaultOutputSchemaField } from '@/ai/utils/createDefaultOutputSchemaField';
import { fieldsToSchema } from '@/ai/utils/fieldsToSchema';
import { schemaToFields } from '@/ai/utils/schemaToFields';
import { FormTextFieldInput } from '@/object-record/record-field/ui/form-types/components/FormTextFieldInput';
import { Select } from '@/ui/input/components/Select';
import { useAtomState } from '@/ui/utilities/state/jotai/hooks/useAtomState';
import { type WorkflowAiAgentAction } from '@/workflow/types/Workflow';
import { WorkflowAiAgentOutputValidationConfig } from '@/workflow/workflow-steps/workflow-actions/ai-agent-action/components/WorkflowAiAgentOutputValidationConfig';
import { WorkflowAiAgentSendFilesConfig } from '@/workflow/workflow-steps/workflow-actions/ai-agent-action/components/WorkflowAiAgentSendFilesConfig';
import { WorkflowOutputSchemaBuilder } from '@/workflow/workflow-steps/workflow-actions/ai-agent-action/components/WorkflowOutputSchemaBuilder';
import { workflowAiAgentActionAgentState } from '@/workflow/workflow-steps/workflow-actions/ai-agent-action/states/workflowAiAgentActionAgentState';
import { WorkflowVariablePicker } from '@/workflow/workflow-variables/components/WorkflowVariablePicker';
import { useMutation, useQuery } from '@apollo/client/react';
import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import type { AgentResponseSchema, ModelConfiguration } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { useDebouncedCallback } from 'use-debounce';
import {
  GetRolesDocument,
  PermissionFlagType,
  UpdateOneAgentDocument,
  type UpdateOneAgentMutationVariables,
} from '~/generated-metadata/graphql';

type WorkflowAiAgentPromptTabProps = {
  action: WorkflowAiAgentAction;
  prompt: string;
  readonly: boolean;
  onPromptChange: (value: string) => void;
  onPromptBlur?: () => void;
  onActionUpdate?: (action: WorkflowAiAgentAction) => void;
  modelSelectDropdownId?: string;
  promptResizable?: boolean;
};

const EMPTY_AGENT_RESPONSE_SCHEMA: AgentResponseSchema = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
};

const getOutputSchemaFieldsFromAgentSchema = (
  schema: AgentResponseSchema | undefined,
): OutputSchemaField[] => {
  const existingFields = schemaToFields(schema ?? EMPTY_AGENT_RESPONSE_SCHEMA);

  return existingFields.length > 0
    ? existingFields
    : [createDefaultOutputSchemaField()];
};

export const WorkflowAiAgentPromptTab = ({
  action,
  prompt,
  readonly,
  onPromptChange,
  onPromptBlur,
  onActionUpdate,
  modelSelectDropdownId = 'select-agent-model',
  promptResizable = false,
}: WorkflowAiAgentPromptTabProps) => {
  const [workflowAiAgentActionAgent, setWorkflowAiAgentActionAgent] =
    useAtomState(workflowAiAgentActionAgentState);
  // DeepSeek is the seeded extract-signals model; keep it selectable even if
  // the workspace has not enabled it in Settings → AI models.
  const { options: aiModelOptions, pinnedOption } = useAiModelOptions({
    variant: 'pinned-default',
    extraModelIds: ['openrouter/deepseek/deepseek-v4.1-flash-1214'],
  });
  const [updateAgent] = useMutation(UpdateOneAgentDocument);
  const { data: rolesData } = useQuery(GetRolesDocument);

  const [outputSchemaFields, setOutputSchemaFields] = useState<
    OutputSchemaField[]
  >(() =>
    getOutputSchemaFieldsFromAgentSchema(
      workflowAiAgentActionAgent?.responseFormat?.schema,
    ),
  );

  const agentRole = rolesData?.getRoles.find(
    (role) => role.id === workflowAiAgentActionAgent?.roleId,
  );
  const hasSendFilesPermission =
    agentRole?.permissionFlags?.some(
      (permissionFlag) =>
        permissionFlag.flag === PermissionFlagType.SEND_FILES_TOOL,
    ) === true;

  // Agent is fetched asynchronously; useState only runs on mount, so re-hydrate
  // once the agent (and its responseFormat) lands — otherwise first open shows
  // a blank "Untitled field" until the panel remounts.
  useEffect(() => {
    if (!isDefined(workflowAiAgentActionAgent)) {
      return;
    }

    setOutputSchemaFields(
      getOutputSchemaFieldsFromAgentSchema(
        workflowAiAgentActionAgent.responseFormat?.schema,
      ),
    );
  }, [workflowAiAgentActionAgent?.id]);

  const updateAgentField = async (
    input: Omit<UpdateOneAgentMutationVariables['input'], 'id'>,
  ) => {
    if (readonly || !workflowAiAgentActionAgent) {
      return;
    }

    const response = await updateAgent({
      variables: {
        input: {
          id: workflowAiAgentActionAgent.id,
          ...input,
        },
      },
    });

    setWorkflowAiAgentActionAgent((currentWorkflowAiAgentActionAgent) =>
      currentWorkflowAiAgentActionAgent
        ? {
            ...currentWorkflowAiAgentActionAgent,
            ...response.data?.updateOneAgent,
          }
        : currentWorkflowAiAgentActionAgent,
    );
  };

  const updateResponseSchema = async (schema: AgentResponseSchema) => {
    await updateAgentField({
      responseFormat: { type: 'json' as const, schema },
    });

    onActionUpdate?.({
      ...action,
      settings: {
        ...action.settings,
        outputSchema: agentResponseSchemaToOutputSchema(schema),
      },
    });
  };

  const debouncedUpdateResponseSchema = useDebouncedCallback(
    updateResponseSchema,
    300,
  );

  if (!workflowAiAgentActionAgent) {
    return (
      <FormTextFieldInput
        multiline
        VariablePicker={WorkflowVariablePicker}
        label={t`Input (Prompt)`}
        placeholder={t`Describe what you want the AI to do...`}
        defaultValue={prompt}
        onChange={onPromptChange}
        onBlur={onPromptBlur}
        readonly={readonly}
        resizable={promptResizable}
      />
    );
  }

  const agent = workflowAiAgentActionAgent;

  const handleModelChange = async (modelId: string) => {
    await updateAgentField({
      modelId,
    });
  };

  const handleModelConfigurationChange = async (
    configuration: ModelConfiguration,
  ) => {
    await updateAgentField({
      modelConfiguration: configuration,
    });
  };

  const handleOutputSchemaChange = (updatedFields: OutputSchemaField[]) => {
    setOutputSchemaFields(updatedFields);
    void debouncedUpdateResponseSchema(fieldsToSchema(updatedFields));
  };

  return (
    <>
      <Select
        label={t`Model`}
        dropdownId={modelSelectDropdownId}
        options={aiModelOptions}
        pinnedOption={pinnedOption}
        value={agent.modelId}
        onChange={handleModelChange}
        showContextualTextInControl={false}
        disabled={readonly}
      />

      <FormTextFieldInput
        multiline
        VariablePicker={WorkflowVariablePicker}
        label={t`Input (Prompt)`}
        placeholder={t`Describe what you want the AI to do...`}
        defaultValue={prompt}
        onChange={onPromptChange}
        onBlur={onPromptBlur}
        readonly={readonly}
        resizable={promptResizable}
      />

      <SettingsAgentModelCapabilities
        selectedModelId={agent.modelId}
        modelConfiguration={agent.modelConfiguration || {}}
        onConfigurationChange={handleModelConfigurationChange}
        disabled={readonly}
      />

      {hasSendFilesPermission && (
        <WorkflowAiAgentSendFilesConfig
          agent={agent}
          readonly={readonly}
          onAgentUpdate={(nextAgent) => {
            setWorkflowAiAgentActionAgent(nextAgent);
          }}
        />
      )}

      <WorkflowOutputSchemaBuilder
        fields={outputSchemaFields}
        onChange={handleOutputSchemaChange}
        readonly={readonly}
      />

      <WorkflowAiAgentOutputValidationConfig
        action={action}
        fields={outputSchemaFields}
        readonly={readonly}
        onActionUpdate={onActionUpdate}
      />
    </>
  );
};
