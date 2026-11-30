import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';
import {
  type ProposedToolCall,
  type ToolCallApprovalResponse,
} from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { Button } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { useSubmitToolCallResponse } from '@/ai/hooks/useSubmitToolCallResponse';
import { type AgentChatPendingToolCallProposal } from '@/ai/types/AgentChatPendingPausingTool';
import { TextArea } from '@/ui/input/components/TextArea';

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

const StyledHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
  padding: 0 ${themeCssVariables.spacing[1]};
`;

const StyledToolLabel = styled.span`
  color: ${themeCssVariables.font.color.light};
  font-size: ${themeCssVariables.font.size.xs};
  font-weight: ${themeCssVariables.font.weight.semiBold};
  text-transform: uppercase;
`;

const StyledSummary = styled.p`
  color: ${themeCssVariables.font.color.primary};
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
  line-height: 1.4;
  margin: 0;
  overflow-wrap: anywhere;
`;

const StyledFieldDiff = styled.div`
  border: 1px solid ${themeCssVariables.border.color.light};
  border-radius: ${themeCssVariables.border.radius.sm};
  display: flex;
  flex-direction: column;
  font-size: ${themeCssVariables.font.size.sm};
  overflow: hidden;
`;

const StyledFieldRow = styled.div`
  display: grid;
  gap: ${themeCssVariables.spacing[2]};
  grid-template-columns: 1fr 1fr;
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[2]};

  & + & {
    border-top: 1px solid ${themeCssVariables.border.color.light};
  }
`;

const StyledFieldName = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  overflow-wrap: anywhere;
`;

const StyledFieldValue = styled.span`
  color: ${themeCssVariables.font.color.secondary};
  overflow-wrap: anywhere;
`;

const StyledActionsRow = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: flex-end;
`;

const readFieldText = (value: unknown): string => {
  if (!isDefined(value)) {
    return '—';
  }

  return typeof value === 'string' ? value : JSON.stringify(value);
};

// An update is the only proposal whose arguments carry a field-level snapshot,
// so it is the only one shown as a current-vs-proposed diff
const readChangedFields = (
  proposal: ProposedToolCall,
): Array<{ name: string; current: unknown; proposed: unknown }> => {
  if (proposal.template !== 'recordUpdate') {
    return [];
  }

  const currentValues = proposal.currentValues ?? {};

  return Object.keys(proposal.arguments)
    .filter((fieldName) => fieldName in currentValues)
    .map((fieldName) => ({
      name: fieldName,
      current: currentValues[fieldName],
      proposed: proposal.arguments[fieldName],
    }));
};

type AiChatToolCallApprovalCardProps = {
  pendingProposal: AgentChatPendingToolCallProposal;
};

export const AiChatToolCallApprovalCard = ({
  pendingProposal,
}: AiChatToolCallApprovalCardProps) => {
  const { t } = useLingui();
  const { messageId, toolCallId, proposal } = pendingProposal;

  const [feedback, setFeedback] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { submitResponse } = useSubmitToolCallResponse();

  const changedFields = readChangedFields(proposal);
  const trimmedFeedback = feedback.trim();

  const submit = async (response: ToolCallApprovalResponse) => {
    if (isSubmitting) {
      return;
    }

    setIsSubmitting(true);

    await submitResponse({
      messageId,
      toolCallId,
      response: response as unknown as Record<string, unknown>,
      optimisticResult: {
        status: response.decision === 'approve' ? 'approved' : 'rejected',
        proposal,
        ...(trimmedFeedback.length > 0 ? { feedback: trimmedFeedback } : {}),
      },
    });
    setIsSubmitting(false);
  };

  const buildFeedback = () =>
    trimmedFeedback.length > 0 ? trimmedFeedback : undefined;

  return (
    <StyledCard>
      <StyledHeader>
        <StyledToolLabel>{proposal.toolLabel}</StyledToolLabel>
        <StyledSummary>{proposal.summary}</StyledSummary>
      </StyledHeader>

      {changedFields.length > 0 && (
        <StyledFieldDiff>
          {changedFields.map((field) => (
            <StyledFieldRow key={field.name}>
              <StyledFieldName>{field.name}</StyledFieldName>
              <StyledFieldValue>
                {readFieldText(field.current)} → {readFieldText(field.proposed)}
              </StyledFieldValue>
            </StyledFieldRow>
          ))}
        </StyledFieldDiff>
      )}

      <TextArea
        textAreaId={`ai-chat-tool-call-feedback-${toolCallId}`}
        placeholder={t`Add a note for the agent (optional)`}
        value={feedback}
        onChange={setFeedback}
        minRows={2}
        maxRows={4}
      />

      <StyledActionsRow>
        <Button
          title={t`Reject`}
          variant="secondary"
          accent="danger"
          size="small"
          disabled={isSubmitting}
          onClick={() =>
            void submit({ decision: 'reject', feedback: buildFeedback() })
          }
        />
        <Button
          title={t`Approve`}
          variant="primary"
          size="small"
          disabled={isSubmitting}
          onClick={() =>
            void submit({ decision: 'approve', feedback: buildFeedback() })
          }
        />
      </StyledActionsRow>
    </StyledCard>
  );
};
