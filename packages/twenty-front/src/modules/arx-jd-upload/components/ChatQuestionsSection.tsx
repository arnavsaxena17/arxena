import { Button } from 'twenty-ui/input';
import { IconInfoCircle, IconMinus, IconPlus } from 'twenty-ui/icon';
import { tokenPairState } from '@/auth/states/tokenPairState';
import { styled } from '@linaria/react';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import axios from 'axios';
import React, { useEffect, useRef, useState } from 'react';
import {
  DEFAULT_SCREENING_PLAN_MODE,
  parseScreeningPlan,
  SCREENING_PLAN_MODES,
  SCREENING_PLAN_MODE_LABELS,
  type ScreeningPlanMode,
} from 'twenty-shared/arx';
import { FindOneProject } from 'twenty-shared/graphql';

import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

import { type FormComponentProps } from '../types/FormComponentProps';
import {
  StyledInput,
  StyledSection,
  StyledSectionContent,
  StyledSectionHeader,
} from './ArxJDUploadModal.styled';

import { REACT_APP_SERVER_BASE_URL } from '~/config';

const StyledHeaderContainer = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
`;

const StyledIconContainer = styled.div`
  align-items: center;
  cursor: help;
  display: inline-flex;
  margin-top: -10px;
  position: relative;

  &:hover::after {
    background-color: ${themeCssVariables.background.primary};
    border-radius: ${themeCssVariables.border.radius.sm};
    box-shadow: ${themeCssVariables.boxShadow.light};
    color: ${themeCssVariables.font.color.primary};
    content: 'These questions will be asked to candidates during the initial chat. You can customize them based on your specific requirements.';
    font-size: ${themeCssVariables.font.size.sm};
    left: 24px;
    max-width: 250px;
    padding: ${themeCssVariables.spacing[2]};
    position: absolute;
    top: -10px;
    transform: translateY(-100%);
    width: max-content;
    z-index: 1000;
  }
`;

const DEFAULT_CHAT_QUESTIONS = [
  'What is your current and expected CTC?',
  'Who do you report to, which functions report to you?',
];

const StyledModeRow = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  margin-bottom: ${themeCssVariables.spacing[2]};
`;

const StyledModeLabel = styled.span`
  color: ${themeCssVariables.font.color.secondary};
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledSelect = styled.select`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${themeCssVariables.font.color.primary};
  font-size: ${themeCssVariables.font.size.sm};
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[2]};
`;

const StyledPlanSummary = styled.div`
  background: ${themeCssVariables.background.transparent.lighter};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${themeCssVariables.font.color.secondary};
  display: flex;
  flex-direction: column;
  font-size: ${themeCssVariables.font.size.sm};
  gap: ${themeCssVariables.spacing[1]};
  margin-bottom: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]};
`;

const StyledQuestionCard = styled.div`
  border: 1px solid ${themeCssVariables.border.color.light};
  border-radius: ${themeCssVariables.border.radius.sm};
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
  margin-bottom: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]};
`;

const StyledQuestionHead = styled.div`
  color: ${themeCssVariables.font.color.secondary};
  font-size: ${themeCssVariables.font.size.xs};
  text-transform: uppercase;
`;

const StyledQuestionMeta = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  display: flex;
  flex-direction: column;
  font-size: ${themeCssVariables.font.size.xs};
  gap: 2px;
`;

/** Empty arrays are truthy in JS — do not use `questions || fallback` or `[]` wins over defaults. */
const resolveChatQuestionsList = (
  flowQuestions: string[] | undefined,
  existingSnapshot: string[] | undefined,
): string[] => {
  if (flowQuestions !== undefined && flowQuestions.length > 0) {
    return flowQuestions;
  }
  if (existingSnapshot && existingSnapshot.length > 0) {
    return existingSnapshot;
  }
  return [...DEFAULT_CHAT_QUESTIONS];
};

export const ChatQuestionsSection: React.FC<FormComponentProps> = ({
  parsedJD,
  setParsedJD,
}) => {
  const tokenPair = useAtomStateValue(tokenPairState);
  const [isLoading, setIsLoading] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  // The mode chosen before a plan exists, so the choice survives until the
  // first generation
  const [pendingMode, setPendingMode] = useState<ScreeningPlanMode>(
    DEFAULT_SCREENING_PLAN_MODE,
  );
  const parsedJDRef = useRef(parsedJD);
  const fetchedProjectIdRef = useRef<string | null>(null);

  parsedJDRef.current = parsedJD;

  useEffect(() => {
    const fetchExistingQuestions = async () => {
      const projectId = parsedJDRef.current?.id;

      if (!projectId) {
        fetchedProjectIdRef.current = null;
        setIsLoading(false);
        return;
      }

      if (fetchedProjectIdRef.current === projectId) {
        setIsLoading(false);
        return;
      }

      try {
        const response = await axios({
          method: 'post',
          url: `${REACT_APP_SERVER_BASE_URL}/graphql`,
          data: {
            operationName: 'FindOneProject',
            variables: {
              objectRecordId: projectId,
            },
            query: FindOneProject,
          },
          headers: {
            Authorization: `Bearer ${tokenPair?.accessOrWorkspaceAgnosticToken?.token}`,
          },
        });

        const questions = Array.isArray(
          response.data?.data?.project?.chatQuestions,
        )
          ? response.data.data.project.chatQuestions
          : [];
        const screeningPlan = parseScreeningPlan(
          response.data?.data?.project?.outreachConfig?.screeningPlan,
        );

        fetchedProjectIdRef.current = projectId;

        const currentParsedJD = parsedJDRef.current;
        if (!currentParsedJD) {
          return;
        }

        if (questions.length > 0) {
          setParsedJD({
            ...currentParsedJD,
            existingChatQuestions: questions,
            screeningPlan,
            chatFlow: {
              ...currentParsedJD.chatFlow,
              questions,
            },
          });
        } else {
          setParsedJD({
            ...currentParsedJD,
            existingChatQuestions: [],
            screeningPlan,
            chatFlow: {
              ...currentParsedJD.chatFlow,
              questions: [...DEFAULT_CHAT_QUESTIONS],
            },
          });
        }
      } catch (error) {
        console.error('Error fetching questions:', error);
      } finally {
        setIsLoading(false);
      }
    };

    setIsLoading(true);
    fetchExistingQuestions();
  }, [
    parsedJD?.id,
    tokenPair?.accessOrWorkspaceAgnosticToken?.token,
    setParsedJD,
  ]);

  if (parsedJD === null) {
    return null;
  }

  const handleKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation();
  };

  const isDuplicateQuestion = (
    questions: string[],
    value: string,
    currentIndex: number,
  ) => {
    return questions.some(
      (question, index) =>
        index !== currentIndex &&
        question.trim().toLowerCase() === value.trim().toLowerCase(),
    );
  };

  const displayQuestions = resolveChatQuestionsList(
    parsedJD.chatFlow?.questions,
    parsedJD.existingChatQuestions,
  );

  const handleChatQuestionAdd = () => {
    const newQuestion = '';

    if (isDuplicateQuestion(displayQuestions, newQuestion, -1)) {
      return;
    }

    setParsedJD({
      ...parsedJD,
      chatFlow: {
        ...parsedJD.chatFlow,
        questions: [...displayQuestions, newQuestion],
      },
    });
  };

  const handleChatQuestionRemove = (index: number) => {
    const updatedQuestions = displayQuestions.filter((_, i) => i !== index);

    setParsedJD({
      ...parsedJD,
      existingChatQuestions: updatedQuestions,
      chatFlow: {
        ...parsedJD.chatFlow,
        questions: updatedQuestions,
      },
    });
  };

  const screeningPlan = parsedJD.screeningPlan ?? null;
  const screeningPlanMode: ScreeningPlanMode =
    screeningPlan?.mode ?? pendingMode;

  const handleModeChange = (mode: ScreeningPlanMode) => {
    setPendingMode(mode);

    if (screeningPlan) {
      setParsedJD({
        ...parsedJD,
        screeningPlan: { ...screeningPlan, mode },
      });
    }
  };

  const handleGeneratePlan = async () => {
    const projectId = parsedJD.id;

    if (!projectId) {
      return;
    }

    setIsGenerating(true);

    try {
      const response = await axios.post(
        `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/screening-plan/generate`,
        { projectId, mode: screeningPlanMode },
        {
          headers: {
            Authorization: `Bearer ${tokenPair?.accessOrWorkspaceAgnosticToken?.token}`,
          },
        },
      );
      const plan = parseScreeningPlan(response.data?.plan);

      if (!plan) {
        return;
      }

      setParsedJD({
        ...parsedJD,
        screeningPlan: plan,
        existingChatQuestions: plan.questions.map((question) => question.text),
        chatFlow: {
          ...parsedJD.chatFlow,
          questions: plan.questions.map((question) => question.text),
        },
      });
    } catch (error) {
      console.error('Error generating the screening plan:', error);
    } finally {
      setIsGenerating(false);
    }
  };

  if (isLoading) {
    return <div>Loading questions...</div>;
  }

  return (
    <StyledSection>
      <StyledHeaderContainer>
        <StyledSectionHeader>Chat Questions</StyledSectionHeader>
        <StyledIconContainer>
          <IconInfoCircle size={14} />
        </StyledIconContainer>
      </StyledHeaderContainer>
      <StyledSectionContent>
        <StyledModeRow>
          <StyledModeLabel>Questions</StyledModeLabel>
          <StyledSelect
            value={screeningPlanMode}
            onChange={(event) =>
              handleModeChange(event.target.value as ScreeningPlanMode)
            }
          >
            {SCREENING_PLAN_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {SCREENING_PLAN_MODE_LABELS[mode]}
              </option>
            ))}
          </StyledSelect>
          <Button
            variant="secondary"
            title={isGenerating ? 'Generating…' : 'Generate with AI'}
            disabled={isGenerating || !parsedJD.id}
            onClick={handleGeneratePlan}
          />
        </StyledModeRow>

        {screeningPlan ? (
          <StyledPlanSummary>
            <div>{screeningPlan.successDefinition}</div>
            <div>
              Pass at {screeningPlan.rubric.passScore} of{' '}
              {screeningPlan.questions.reduce(
                (total, question) => total + question.weight * 2,
                0,
              )}
              . {screeningPlan.rubric.scale}
            </div>
            {screeningPlan.assumptions.length > 0 ? (
              <div>Assumed: {screeningPlan.assumptions.join('; ')}</div>
            ) : null}
          </StyledPlanSummary>
        ) : null}

        {screeningPlan
          ? screeningPlan.questions.map((question, index) => (
              <StyledQuestionCard key={question.id}>
                <StyledQuestionHead>
                  <span>
                    {index + 1}.{' '}
                    {question.kind === 'knockout' ? 'Knockout' : 'Capability'} ·
                    weight {question.weight}
                  </span>
                </StyledQuestionHead>
                <StyledInput
                  value={question.text}
                  onChange={(event) => {
                    const questions = screeningPlan.questions.map((item) =>
                      item.id === question.id
                        ? { ...item, text: event.target.value }
                        : item,
                    );

                    setParsedJD({
                      ...parsedJD,
                      screeningPlan: { ...screeningPlan, questions },
                      chatFlow: {
                        ...parsedJD.chatFlow,
                        questions: questions.map((item) => item.text),
                      },
                    });
                  }}
                  placeholder="Enter question"
                  onKeyDown={handleKeyDown}
                />
                <StyledQuestionMeta>
                  <div>Tests: {question.tests}</div>
                  <div>Strong answer: {question.strongAnswer}</div>
                  {question.redFlags.length > 0 ? (
                    <div>Red flags: {question.redFlags.join('; ')}</div>
                  ) : null}
                  {question.disqualifyingAnswer ? (
                    <div>Disqualifies: {question.disqualifyingAnswer}</div>
                  ) : null}
                </StyledQuestionMeta>
              </StyledQuestionCard>
            ))
          : displayQuestions.map((question, index) => (
              <div
                key={index}
                style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}
              >
                <StyledInput
                  value={question}
                  onChange={(e) => {
                    const newValue = e.target.value;
                    const questions = [...displayQuestions];

                    if (isDuplicateQuestion(questions, newValue, index)) {
                      return;
                    }

                    questions[index] = newValue;

                    setParsedJD({
                      ...parsedJD,
                      chatFlow: {
                        ...parsedJD.chatFlow,
                        questions,
                      },
                    });
                  }}
                  placeholder="Enter question"
                  onKeyDown={handleKeyDown}
                />
                <Button
                  variant="secondary"
                  title="Remove"
                  Icon={IconMinus}
                  onClick={() => handleChatQuestionRemove(index)}
                />
              </div>
            ))}

        {screeningPlan ? null : (
          <Button
            variant="secondary"
            title="Add Question"
            Icon={IconPlus}
            onClick={handleChatQuestionAdd}
          />
        )}
      </StyledSectionContent>
    </StyledSection>
  );
};
