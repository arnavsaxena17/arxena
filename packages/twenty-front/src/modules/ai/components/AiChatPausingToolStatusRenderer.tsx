import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { isNonEmptyString } from '@sniptt/guards';
import { getToolName, type DynamicToolUIPart, type ToolUIPart } from 'ai';
import { useContext } from 'react';
import {
  ASK_QUESTIONS_TOOL_NAME,
  ASK_QUESTION_TOOL_NAME,
  PROPOSE_TOOL_CALL_TOOL_NAME,
  REQUEST_FORM_TOOL_NAME,
  type AskQuestionToolResult,
  type AskQuestionsToolResult,
  type ProposeToolCallToolResult,
  type RequestFormToolResult,
} from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { IconHelpCircle } from 'twenty-ui/icon';
import { ThemeContext, themeCssVariables } from 'twenty-ui/theme-constants';

import { ShimmeringText } from '@/ai/components/ShimmeringText';

const StyledContainer = styled.div`
  align-items: flex-start;
  color: ${themeCssVariables.font.color.tertiary};
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
  padding: ${themeCssVariables.spacing[1]} 0;

  svg {
    flex-shrink: 0;
    margin-top: 1px;
  }
`;

const StyledMessage = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
`;

const StyledAnswersCard = styled.div`
  background-color: ${themeCssVariables.background.transparent.lighter};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[3]};
`;

const StyledAnswerBlock = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing['0.5']};
  min-width: 0;
`;

const StyledAnswerQuestion = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
  overflow-wrap: anywhere;
`;

const StyledAnswerValue = styled.span`
  color: ${themeCssVariables.font.color.secondary};
  font-size: ${themeCssVariables.font.size.sm};
  overflow-wrap: anywhere;
`;

const readValueText = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

const readAnswerText = (
  freeText: string | undefined,
  optionLabels: Array<string | undefined>,
): string =>
  isNonEmptyString(freeText)
    ? freeText
    : optionLabels.filter(isNonEmptyString).join(', ');

const buildAnswerRows = (
  toolName: string,
  result: Record<string, unknown>,
): Array<{ prompt: string; value: string }> => {
  switch (toolName) {
    case ASK_QUESTION_TOOL_NAME: {
      const { question, answer } = result as unknown as AskQuestionToolResult;

      if (!isDefined(question) || !isDefined(answer)) {
        return [];
      }

      const value = readAnswerText(
        answer.freeText,
        answer.selectedOptionIndices.map(
          (optionIndex) => question.options[optionIndex]?.label,
        ),
      );

      return value.length > 0 ? [{ prompt: question.question, value }] : [];
    }
    // Answers recorded by the plural tool before it was replaced
    case ASK_QUESTIONS_TOOL_NAME: {
      const { questions, answers } =
        result as unknown as AskQuestionsToolResult;

      return (questions ?? []).flatMap((question, index) => {
        const answer = answers?.find(
          (candidate) => candidate.questionIndex === index,
        );

        if (!isDefined(answer)) {
          return [];
        }

        const value = readAnswerText(
          answer.freeText,
          answer.selectedOptionIndices.map(
            (optionIndex) => question.options[optionIndex]?.label,
          ),
        );

        return value.length > 0 ? [{ prompt: question.question, value }] : [];
      });
    }
    case REQUEST_FORM_TOOL_NAME: {
      const { values } = result as unknown as RequestFormToolResult;

      return Object.entries(values ?? {}).map(([fieldName, value]) => ({
        prompt: fieldName,
        value: readValueText(value),
      }));
    }
    case PROPOSE_TOOL_CALL_TOOL_NAME: {
      const { proposal, feedback, error, status } =
        result as unknown as ProposeToolCallToolResult;

      if (!isDefined(proposal)) {
        return [];
      }

      const outcome = isNonEmptyString(error) ? error : feedback;

      return [
        {
          prompt: proposal.summary,
          value: [status, outcome].filter(isNonEmptyString).join(' · '),
        },
      ];
    }
    default:
      return [];
  }
};

export const AiChatPausingToolStatusRenderer = ({
  toolPart,
  isStreaming,
}: {
  toolPart: ToolUIPart | DynamicToolUIPart;
  isStreaming: boolean;
}) => {
  const { t } = useLingui();
  const { theme } = useContext(ThemeContext);

  const toolName = getToolName(toolPart);
  const result = (
    toolPart.output as { result?: Record<string, unknown> } | null
  )?.result;
  const status = result?.status;

  if (!isDefined(result) || status === 'pending') {
    const label =
      toolName === ASK_QUESTION_TOOL_NAME
        ? t`Asking a question...`
        : toolName === ASK_QUESTIONS_TOOL_NAME
          ? t`Asking questions...`
          : toolName === REQUEST_FORM_TOOL_NAME
            ? t`Waiting for your form...`
            : toolName === PROPOSE_TOOL_CALL_TOOL_NAME
              ? t`Waiting for your approval...`
              : t`Waiting for your input...`;

    return (
      <StyledContainer>
        <IconHelpCircle size={theme.icon.size.sm} />
        {isStreaming ? (
          <ShimmeringText>
            <StyledMessage>{label}</StyledMessage>
          </ShimmeringText>
        ) : (
          <StyledMessage>{label}</StyledMessage>
        )}
      </StyledContainer>
    );
  }

  const rows = buildAnswerRows(toolName, result);

  if (rows.length === 0) {
    return null;
  }

  return (
    <StyledAnswersCard>
      {rows.map((row) => (
        <StyledAnswerBlock key={row.prompt}>
          <StyledAnswerQuestion>{row.prompt}</StyledAnswerQuestion>
          <StyledAnswerValue>{row.value}</StyledAnswerValue>
        </StyledAnswerBlock>
      ))}
    </StyledAnswersCard>
  );
};
