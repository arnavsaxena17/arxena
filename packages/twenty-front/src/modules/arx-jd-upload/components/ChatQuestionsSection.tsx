import { Button } from 'twenty-ui/input';
import { IconInfoCircle, IconMinus, IconPlus } from 'twenty-ui/icon';
import { tokenPairState } from '@/auth/states/tokenPairState';
import { styled } from '@linaria/react';
import { themeCssVariables } from 'twenty-ui/theme-constants';
import axios from 'axios';
import React, { useEffect, useRef, useState } from 'react';
import { parseScreeningPlan } from 'twenty-shared/arx';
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
        {screeningPlan ? (
          <StyledPlanSummary>
            <div>{screeningPlan.successDefinition}</div>
            {screeningPlan.disqualifiers.length > 0 ? (
              <div>Rules out: {screeningPlan.disqualifiers.join('; ')}</div>
            ) : null}
          </StyledPlanSummary>
        ) : null}

        {screeningPlan
          ? screeningPlan.questions.map((question) => (
              <StyledQuestionCard key={question.id}>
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
                  {question.tests ? <div>Tests: {question.tests}</div> : null}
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
