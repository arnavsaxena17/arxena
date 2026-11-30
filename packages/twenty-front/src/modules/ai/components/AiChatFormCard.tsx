import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import { type RequestFormField } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { IconArrowUp } from 'twenty-ui/icon';
import { RoundedIconButton } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { TextInput } from '@/ui/input/components/TextInput';
import { type AgentChatPendingForm } from '@/ai/types/AgentChatPendingPausingTool';
import { useSubmitToolCallResponse } from '@/ai/hooks/useSubmitToolCallResponse';

const StyledCard = styled.div`
  background-color: ${themeCssVariables.background.transparent.lighter};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[2]};
  width: 100%;
`;

const StyledFields = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
`;

const StyledActionsRow = styled.div`
  align-items: center;
  display: flex;
  justify-content: flex-end;
`;

const readTextValue = (value: unknown): string =>
  isDefined(value) ? String(value) : '';

type AiChatFormCardProps = {
  pendingForm: AgentChatPendingForm;
};

// Values are collected as text and handed to the server keyed by field name;
// the field types the agent asked for decide what the server accepts
export const AiChatFormCard = ({ pendingForm }: AiChatFormCardProps) => {
  const { t } = useLingui();
  const { messageId, toolCallId, fields } = pendingForm;

  const [values, setValues] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { submitResponse } = useSubmitToolCallResponse();

  const isFilled = fields.every((field) => {
    if (field.type === 'BOOLEAN') {
      return true;
    }

    return (values[field.name] ?? '').trim().length > 0;
  });

  const submit = async () => {
    if (isSubmitting || !isFilled) {
      return;
    }

    setIsSubmitting(true);

    const submittedValues = Object.fromEntries(
      fields
        .filter((field) => (values[field.name] ?? '').trim().length > 0)
        .map((field) => [field.name, values[field.name].trim()]),
    );

    await submitResponse({
      messageId,
      toolCallId,
      response: submittedValues,
      optimisticResult: { status: 'answered', values: submittedValues },
    });
    setIsSubmitting(false);
  };

  return (
    <StyledCard>
      <StyledFields>
        {fields.map((field: RequestFormField) => (
          <TextInput
            key={field.name}
            label={field.label}
            placeholder={field.placeholder ?? t`Enter a value`}
            value={readTextValue(values[field.name])}
            onChange={(text) =>
              setValues((previous) => ({ ...previous, [field.name]: text }))
            }
            fullWidth
          />
        ))}
      </StyledFields>
      <StyledActionsRow>
        <RoundedIconButton
          Icon={IconArrowUp}
          size="medium"
          onClick={() => void submit()}
          disabled={!isFilled || isSubmitting}
        />
      </StyledActionsRow>
    </StyledCard>
  );
};
