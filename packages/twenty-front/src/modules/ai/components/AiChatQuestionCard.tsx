import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { type KeyboardEvent, useContext, useState } from 'react';
import { type AskQuestionResponse } from 'twenty-shared/ai';
import { isDefined } from 'twenty-shared/utils';
import { AppTooltip, TooltipDelay } from 'twenty-ui/surfaces';
import {
  IconArrowUp,
  IconInfoCircle,
  type IconComponent,
  IconSquareNumber1,
  IconSquareNumber2,
  IconSquareNumber3,
  IconSquareNumber4,
  IconSquareNumber5,
  IconSquareNumber6,
  IconSquareNumber7,
  IconSquareNumber8,
  IconSquareNumber9,
} from 'twenty-ui/icon';
import {
  LightIconButton,
  RoundedIconButton,
  type SelectOption,
} from 'twenty-ui/input';
import { ThemeContext, themeCssVariables } from 'twenty-ui/theme-constants';

import { AgentChatFileUploadButton } from '@/ai/components/internal/AgentChatFileUploadButton';
import { AiChatContextUsageButton } from '@/ai/components/internal/AiChatContextUsageButton';
import { TextWithRecordLinks } from '@/ai/components/TextWithRecordLinks';
import { useAgentChatModelId } from '@/ai/hooks/useAgentChatModelId';
import { useAiModelOptions } from '@/ai/hooks/useAiModelOptions';
import { useSubmitToolCallResponse } from '@/ai/hooks/useSubmitToolCallResponse';
import { useWorkspaceAiModelAvailability } from '@/ai/hooks/useWorkspaceAiModelAvailability';
import { agentChatUserSelectedModelState } from '@/ai/states/agentChatUserSelectedModelState';
import { type AgentChatPendingQuestion } from '@/ai/types/AgentChatPendingPausingTool';
import { Select } from '@/ui/input/components/Select';
import { useSetAtomState } from '@/ui/utilities/state/jotai/hooks/useSetAtomState';

const NUMBER_ICONS: IconComponent[] = [
  IconSquareNumber1,
  IconSquareNumber2,
  IconSquareNumber3,
  IconSquareNumber4,
  IconSquareNumber5,
  IconSquareNumber6,
  IconSquareNumber7,
  IconSquareNumber8,
  IconSquareNumber9,
];

const StyledCard = styled.div`
  background-color: ${themeCssVariables.background.transparent.lighter};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
`;

const StyledQuestionSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[2]};
`;

const StyledQuestionHeaderRow = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  justify-content: space-between;
  min-height: 24px;
  padding-left: ${themeCssVariables.spacing[1]};
`;

const StyledQuestionHeader = styled.span`
  color: ${themeCssVariables.font.color.light};
  font-size: ${themeCssVariables.font.size.xs};
  font-weight: ${themeCssVariables.font.weight.semiBold};
`;

const StyledQuestionText = styled.p`
  color: ${themeCssVariables.font.color.primary};
  flex: 1 0 0;
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
  line-height: 1.4;
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
`;

const StyledOptionsList = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing['0.5']};
`;

const StyledOptionRow = styled.div<{ isHighlighted: boolean }>`
  align-items: center;
  background: ${({ isHighlighted }) =>
    isHighlighted
      ? themeCssVariables.background.transparent.light
      : 'transparent'};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  cursor: pointer;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  height: 32px;
  justify-content: space-between;
  overflow: hidden;
  padding: 0 ${themeCssVariables.spacing[1]};

  &:hover {
    background: ${themeCssVariables.background.transparent.light};
  }
`;

const StyledOptionLeft = styled.div`
  align-items: center;
  display: flex;
  flex: 1 0 0;
  gap: ${themeCssVariables.spacing[2]};
  min-width: 0;
  overflow: hidden;
`;

const StyledOptionLabel = styled.span`
  color: ${themeCssVariables.font.color.secondary};
  flex-shrink: 0;
  font-size: ${themeCssVariables.font.size.md};
  line-height: 1.4;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const StyledRecommended = styled.span`
  color: ${themeCssVariables.font.color.light};
  flex-shrink: 0;
  font-size: ${themeCssVariables.font.size.md};
  line-height: 1.4;
`;

const StyledDivider = styled.div`
  background: ${themeCssVariables.border.color.light};
  height: 1px;
  width: 100%;
`;

const StyledComposerSection = styled.div`
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  min-height: 80px;
  padding: ${themeCssVariables.spacing[2]};
`;

const StyledFreeTextArea = styled.textarea`
  background: transparent;
  border: none;
  color: ${themeCssVariables.font.color.primary};
  flex: 1 0 0;
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.md};
  line-height: 1.4;
  min-height: 24px;
  outline: none;
  resize: none;

  &::placeholder {
    color: ${themeCssVariables.font.color.light};
    font-weight: ${themeCssVariables.font.weight.medium};
  }
`;

const StyledActionsRow = styled.div`
  align-items: center;
  display: flex;
  justify-content: space-between;
  width: 100%;
`;

const StyledLeftActions = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing['0.5']};
`;

const StyledRightActions = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
`;

const buildAnswer = (
  selectedOptionIndices: number[],
  freeText: string,
): AskQuestionResponse => {
  const trimmedFreeText = freeText.trim();

  return {
    selectedOptionIndices,
    ...(trimmedFreeText.length > 0 ? { freeText: trimmedFreeText } : {}),
  };
};

type AiChatQuestionCardProps = {
  pendingQuestion: AgentChatPendingQuestion;
};

export const AiChatQuestionCard = ({
  pendingQuestion,
}: AiChatQuestionCardProps) => {
  const { t } = useLingui();
  const { theme } = useContext(ThemeContext);
  const { messageId, toolCallId, questions } = pendingQuestion;

  // A question call carries one question; older plural calls are answered by
  // their first question only
  const question = questions[0];

  const [selectedOptionIndices, setSelectedOptionIndices] = useState<number[]>(
    [],
  );
  const [freeText, setFreeText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { submitResponse } = useSubmitToolCallResponse();

  const { options: modelOptions, pinnedOption } = useAiModelOptions({
    variant: 'pinned-default',
  });
  const { enabledModels } = useWorkspaceAiModelAvailability();
  const hasNoEnabledModels = enabledModels.length === 0;
  const { selectedModelId } = useAgentChatModelId();
  const setAgentChatUserSelectedModel = useSetAtomState(
    agentChatUserSelectedModelState,
  );
  const defaultPinnedOption: SelectOption<string | null> | undefined =
    pinnedOption ? { ...pinnedOption, value: null } : undefined;

  const isAnswered =
    selectedOptionIndices.length > 0 || freeText.trim().length > 0;

  const submit = async () => {
    if (isSubmitting || !isAnswered) {
      return;
    }

    setIsSubmitting(true);

    const answer = buildAnswer(selectedOptionIndices, freeText);

    await submitResponse({
      messageId,
      toolCallId,
      response: answer as unknown as Record<string, unknown>,
      optimisticResult: { status: 'answered', answer },
    });
    setIsSubmitting(false);
  };

  const handleSelectOption = (optionIndex: number) => {
    if (question.allowMultiSelect === true) {
      setSelectedOptionIndices((previous) =>
        previous.includes(optionIndex)
          ? previous.filter((value) => value !== optionIndex)
          : [...previous, optionIndex],
      );

      return;
    }

    setSelectedOptionIndices([optionIndex]);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <StyledCard>
      <StyledQuestionSection>
        <StyledQuestionHeaderRow>
          <StyledQuestionText>
            <TextWithRecordLinks text={question.question} />
          </StyledQuestionText>
        </StyledQuestionHeaderRow>

        {question.header.length > 0 && (
          <StyledQuestionHeader>{question.header}</StyledQuestionHeader>
        )}

        <StyledOptionsList>
          {question.options.map((option, optionIndex) => {
            const NumberIcon =
              NUMBER_ICONS[optionIndex] ??
              NUMBER_ICONS[NUMBER_ICONS.length - 1];
            const isSelected = selectedOptionIndices.includes(optionIndex);
            const isHighlighted =
              isSelected ||
              (selectedOptionIndices.length === 0 &&
                option.isRecommended === true);
            const tooltipId = `ask-question-option-${toolCallId}-${optionIndex}`;

            return (
              <StyledOptionRow
                key={optionIndex}
                isHighlighted={isHighlighted}
                role="button"
                tabIndex={0}
                onClick={() => handleSelectOption(optionIndex)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) {
                    return;
                  }

                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    handleSelectOption(optionIndex);
                  }
                }}
              >
                <StyledOptionLeft>
                  <NumberIcon
                    size={theme.icon.size.sm}
                    color={themeCssVariables.font.color.tertiary}
                  />
                  <StyledOptionLabel>
                    <TextWithRecordLinks text={option.label} />
                  </StyledOptionLabel>
                  {option.isRecommended === true && (
                    <StyledRecommended>· {t`Recommended`}</StyledRecommended>
                  )}
                </StyledOptionLeft>
                {isDefined(option.description) && (
                  <>
                    <span
                      id={tooltipId}
                      onClick={(event) => event.stopPropagation()}
                    >
                      <LightIconButton
                        Icon={IconInfoCircle}
                        size="small"
                        accent="tertiary"
                      />
                    </span>
                    <AppTooltip
                      anchorSelect={`#${tooltipId}`}
                      content={option.description}
                      delay={TooltipDelay.shortDelay}
                      place="left"
                    />
                  </>
                )}
              </StyledOptionRow>
            );
          })}
        </StyledOptionsList>
      </StyledQuestionSection>

      <StyledDivider />

      <StyledComposerSection>
        <StyledFreeTextArea
          value={freeText}
          placeholder={t`Type anything to do differently.`}
          onChange={(event) => setFreeText(event.target.value)}
          onKeyDown={handleKeyDown}
          autoFocus
        />
        <StyledActionsRow>
          <StyledLeftActions>
            <AgentChatFileUploadButton />
            <AiChatContextUsageButton />
          </StyledLeftActions>
          <StyledRightActions>
            <Select
              dropdownId="ai-chat-question-model-select"
              value={selectedModelId}
              onChange={setAgentChatUserSelectedModel}
              options={modelOptions}
              pinnedOption={defaultPinnedOption}
              disabled={hasNoEnabledModels}
              selectSizeVariant="small"
              showContextualTextInControl={false}
              withSearchInput
              dropdownOffset={{ x: 0, y: 8 }}
            />
            <RoundedIconButton
              Icon={IconArrowUp}
              size="medium"
              onClick={() => void submit()}
              disabled={!isAnswered || isSubmitting}
            />
          </StyledRightActions>
        </StyledActionsRow>
      </StyledComposerSection>
    </StyledCard>
  );
};
