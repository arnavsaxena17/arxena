import { styled } from '@linaria/react';
import { Tag } from 'twenty-ui/data-display';
import { Toggle } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { JudgeScoreBandBar } from '@/command-menu-item/engine-command/record/arx/components/JudgeScoreBandBar';
import {
  JudgeCallout,
  JudgeDisclosure,
  JudgeStatGrid,
  StyledJudgeCard,
  StyledJudgeMuted,
  StyledJudgePre,
  StyledJudgeSection,
  StyledJudgeSectionTitle,
  StyledJudgeTagRow,
  StyledJudgeText,
} from '@/command-menu-item/engine-command/record/arx/components/JudgeSelectedStyled';
import { type JudgePreview } from '@/command-menu-item/engine-command/record/arx/utils/judgeSelectedTypes';

const PEOPLE_SHOWN = 20;

const StyledCriterion = styled.div`
  align-items: flex-start;
  border-top: 1px solid ${themeCssVariables.border.color.light};
  display: flex;
  gap: ${themeCssVariables.spacing[3]};
  padding-top: ${themeCssVariables.spacing[3]};

  &:first-of-type {
    border-top: none;
    padding-top: 0;
  }
`;

const StyledCriterionTags = styled.div`
  align-items: flex-start;
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  gap: ${themeCssVariables.spacing[1]};
  width: 112px;
`;

const StyledOption = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[3]};
  justify-content: space-between;
`;

const StyledOptionText = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2px;
`;

const StyledOptionTitle = styled.div`
  color: ${themeCssVariables.font.color.primary};
  font-size: ${themeCssVariables.font.size.md};
  font-weight: ${themeCssVariables.font.weight.medium};
`;

const describeRange = (range: {
  min?: number;
  max?: number;
  idealMin?: number;
  idealMax?: number;
}): string =>
  [
    range.min !== undefined ? `min ${range.min}` : '',
    range.idealMin !== undefined || range.idealMax !== undefined
      ? `ideal ${range.idealMin ?? '…'}–${range.idealMax ?? '…'}`
      : '',
    range.max !== undefined ? `max ${range.max}` : '',
  ]
    .filter((part) => part !== '')
    .join(', ');

type JudgeSelectedPreviewProps = {
  preview: JudgePreview;
  selectedCount: number;
  screen: boolean;
  onScreenChange: (screen: boolean) => void;
  savePassesToCrm: boolean;
  onSavePassesToCrmChange: (save: boolean) => void;
};

export const JudgeSelectedPreview = ({
  preview,
  selectedCount,
  screen,
  onScreenChange,
  savePassesToCrm,
  onSavePassesToCrmChange,
}: JudgeSelectedPreviewProps) => {
  const judgeable = preview.records.length;
  const decidedByCode = preview.records.filter(
    (record) => record.decidedByCode,
  ).length;
  const leftAsIs = preview.notJudgeable.length;

  return (
    <>
      <JudgeStatGrid
        stats={[
          { label: 'Will be judged', value: judgeable, isHighlighted: true },
          { label: 'Fail a hard limit (no model call)', value: decidedByCode },
          { label: 'Already have a verdict, left as is', value: leftAsIs },
        ]}
      />

      {judgeable === 0 && (
        <JudgeCallout>
          None of the {selectedCount} selected{' '}
          {selectedCount === 1 ? 'person' : 'people'} can be judged. People with
          a CV or conversation verdict, or who said no, keep their current
          result. Select people who have only been sourced.
        </JudgeCallout>
      )}

      <StyledJudgeSection>
        <StyledJudgeSectionTitle>Requirement</StyledJudgeSectionTitle>
        <StyledJudgeCard>
          <StyledJudgeText>
            {preview.mandate.who || 'No description of who is wanted'}
          </StyledJudgeText>
          <StyledJudgeTagRow>
            <Tag
              color={preview.mandate.source === 'project' ? 'blue' : 'orange'}
              text={
                preview.mandate.source === 'project'
                  ? `Project mandate v${preview.mandate.version ?? 1}`
                  : 'Thread brief (no mandate yet)'
              }
            />
            <Tag color="gray" text={preview.model} />
          </StyledJudgeTagRow>
          <JudgeScoreBandBar scoreBands={preview.scoreBands} />
        </StyledJudgeCard>
      </StyledJudgeSection>

      <StyledJudgeSection>
        <StyledJudgeSectionTitle>
          Criteria · {preview.criteria.length}
        </StyledJudgeSectionTitle>
        <StyledJudgeCard>
          {preview.criteria.map((criterion) => (
            <StyledCriterion key={criterion.key}>
              <StyledCriterionTags>
                <Tag
                  color={criterion.mustHave ? 'red' : 'blue'}
                  text={
                    criterion.mustHave
                      ? 'Must-have'
                      : `Nice-to-have ×${criterion.weight}`
                  }
                  preventShrink
                />
                {criterion.answeredBy === 'code' && (
                  <Tag color="gray" text="Checked by code" preventShrink />
                )}
              </StyledCriterionTags>
              <StyledJudgeText>{criterion.description}</StyledJudgeText>
            </StyledCriterion>
          ))}
        </StyledJudgeCard>
      </StyledJudgeSection>

      {(preview.scoring !== undefined || preview.structured.length > 0) && (
        <StyledJudgeSection>
          <StyledJudgeSectionTitle>
            Ranking inside the band
          </StyledJudgeSectionTitle>
          <StyledJudgeCard>
            {preview.scoring?.dimensions.map((dimension) => (
              <StyledJudgeMuted key={dimension.key}>
                <strong>{dimension.key}</strong> · weight {dimension.weight},
                graded 1–5 by the model. 5 = {dimension.anchors.high}; 1 ={' '}
                {dimension.anchors.low}
              </StyledJudgeMuted>
            ))}
            {preview.structured.map((part) => (
              <StyledJudgeMuted key={part.key}>
                <strong>{part.field}</strong> · weight {part.weight}, scored by
                code.{' '}
                {part.range !== undefined ? describeRange(part.range) : ''}
                {part.tiers !== undefined
                  ? `Direct ${part.tiers.direct.join(', ')}; adjacent ${part.tiers.adjacent.join(', ')}`
                  : ''}
              </StyledJudgeMuted>
            ))}
          </StyledJudgeCard>
        </StyledJudgeSection>
      )}

      <StyledJudgeSection>
        <StyledJudgeSectionTitle>Options</StyledJudgeSectionTitle>
        <StyledJudgeCard>
          <StyledOption>
            <StyledOptionText>
              <StyledOptionTitle>
                Screen with the cheap model first
              </StyledOptionTitle>
              <StyledJudgeMuted>
                People it is sure fail a must-have get no model reason
              </StyledJudgeMuted>
            </StyledOptionText>
            <Toggle value={screen} onChange={onScreenChange} />
          </StyledOption>
          <StyledOption>
            <StyledOptionText>
              <StyledOptionTitle>Save new passes to the CRM</StyledOptionTitle>
              <StyledJudgeMuted>
                People who newly pass are added as candidates
              </StyledJudgeMuted>
            </StyledOptionText>
            <Toggle
              value={savePassesToCrm}
              onChange={onSavePassesToCrmChange}
            />
          </StyledOption>
        </StyledJudgeCard>
      </StyledJudgeSection>

      <StyledJudgeSection>
        <StyledJudgeSectionTitle>Technical details</StyledJudgeSectionTitle>
        {preview.prompts.map((prompt) => (
          <JudgeDisclosure
            key={prompt.stage}
            summary={`Prompt sent at the ${prompt.stage} stage`}
          >
            <StyledJudgePre>{prompt.systemPrompt}</StyledJudgePre>
          </JudgeDisclosure>
        ))}
        {preview.screen.on && (
          <JudgeDisclosure summary="Screen questions">
            <StyledJudgePre>
              {JSON.stringify(preview.screen.questions, null, 2)}
            </StyledJudgePre>
          </JudgeDisclosure>
        )}
        {judgeable > 0 && (
          <JudgeDisclosure summary={`What is sent per person · ${judgeable}`}>
            {preview.records.slice(0, PEOPLE_SHOWN).map((record) => (
              <JudgeDisclosure
                key={record.id}
                summary={
                  <>
                    {record.name} · {record.stage}
                    {record.decidedByCode ? ' · fails a hard limit' : ''}
                  </>
                }
              >
                <StyledJudgePre>{record.text}</StyledJudgePre>
                {record.structured.length > 0 && (
                  <StyledJudgeMuted>
                    {record.structured
                      .map((part) =>
                        part.missing
                          ? `${part.label}: missing`
                          : `${part.label} ${part.note}: ${part.value.toFixed(2)}`,
                      )
                      .join(' · ')}
                  </StyledJudgeMuted>
                )}
              </JudgeDisclosure>
            ))}
            {judgeable > PEOPLE_SHOWN && (
              <StyledJudgeMuted>
                and {judgeable - PEOPLE_SHOWN} more
              </StyledJudgeMuted>
            )}
          </JudgeDisclosure>
        )}
      </StyledJudgeSection>
    </>
  );
};
