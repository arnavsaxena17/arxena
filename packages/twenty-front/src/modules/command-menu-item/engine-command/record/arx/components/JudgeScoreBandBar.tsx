import { styled } from '@linaria/react';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { type JudgePreview } from '@/command-menu-item/engine-command/record/arx/utils/judgeSelectedTypes';

const StyledWrap = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
`;

const StyledBar = styled.div`
  border-radius: ${themeCssVariables.border.radius.pill};
  display: flex;
  gap: 2px;
  height: 6px;
  overflow: hidden;
`;

const StyledSegment = styled.div<{ color: string }>`
  background: ${({ color }) => color};
`;

const StyledLabels = styled.div`
  display: flex;
  gap: 2px;
`;

const StyledLabel = styled.div<{ color: string }>`
  color: ${({ color }) => color};
  font-size: ${themeCssVariables.font.size.xs};
  font-weight: ${themeCssVariables.font.weight.medium};
  white-space: nowrap;
`;

type JudgeScoreBandBarProps = {
  scoreBands: JudgePreview['scoreBands'];
};

// Score bands drawn to scale on 0–100 so the pass line is visible at a glance
export const JudgeScoreBandBar = ({ scoreBands }: JudgeScoreBandBarProps) => {
  const undecidedFrom = scoreBands.unknown.min;
  const passFrom = scoreBands.pass.min;
  const segments = [
    {
      key: 'fail',
      width: undecidedFrom,
      text: themeCssVariables.tag.text.red,
      label: `Fail < ${undecidedFrom}`,
    },
    {
      key: 'unknown',
      width: passFrom - undecidedFrom,
      text: themeCssVariables.tag.text.orange,
      label: `Undecided ${undecidedFrom}–${scoreBands.unknown.max}`,
    },
    {
      key: 'pass',
      width: 100 - passFrom,
      text: themeCssVariables.tag.text.green,
      label: `Pass ≥ ${passFrom}`,
    },
  ];

  return (
    <StyledWrap>
      <StyledBar>
        {segments.map((segment) => (
          <StyledSegment
            key={segment.key}
            color={segment.text}
            style={{ flexGrow: Math.max(segment.width, 1), flexBasis: 0 }}
          />
        ))}
      </StyledBar>
      <StyledLabels>
        {segments.map((segment) => (
          <StyledLabel
            key={segment.key}
            color={segment.text}
            style={{ flexGrow: Math.max(segment.width, 1), flexBasis: 0 }}
          >
            {segment.label}
          </StyledLabel>
        ))}
      </StyledLabels>
    </StyledWrap>
  );
};
