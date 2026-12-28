import { styled } from '@linaria/react';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import {
  type OutreachColumnValueType,
  type OutreachFilterCondition,
  type OutreachFilterOperator,
  isOutreachOperatorWithoutValue,
} from '@/outreach-home/utils/outreachColumnFilter';

type OperatorOption = { operator: OutreachFilterOperator; label: string };

const TEXT_OPERATORS: OperatorOption[] = [
  { operator: 'contains', label: 'Contains' },
  { operator: 'notContains', label: 'Does not contain' },
  { operator: 'equals', label: 'Equals' },
  { operator: 'notEquals', label: 'Does not equal' },
  { operator: 'beginsWith', label: 'Begins with' },
  { operator: 'endsWith', label: 'Ends with' },
];

const BLANK_OPERATORS: OperatorOption[] = [
  { operator: 'empty', label: 'Is blank' },
  { operator: 'notEmpty', label: 'Is not blank' },
];

const OPERATORS_BY_TYPE: Record<OutreachColumnValueType, OperatorOption[]> = {
  text: [...TEXT_OPERATORS, ...BLANK_OPERATORS],
  number: [
    { operator: 'equals', label: 'Equals' },
    { operator: 'notEquals', label: 'Does not equal' },
    { operator: 'greaterThan', label: 'Greater than' },
    { operator: 'greaterThanOrEqual', label: 'Greater than or equal to' },
    { operator: 'lessThan', label: 'Less than' },
    { operator: 'lessThanOrEqual', label: 'Less than or equal to' },
    { operator: 'between', label: 'Between' },
    { operator: 'top', label: 'Top N' },
    { operator: 'bottom', label: 'Bottom N' },
    { operator: 'aboveAverage', label: 'Above average' },
    { operator: 'belowAverage', label: 'Below average' },
    { operator: 'contains', label: 'Contains' },
    { operator: 'notContains', label: 'Does not contain' },
    ...BLANK_OPERATORS,
  ],
  date: [
    { operator: 'equals', label: 'On' },
    { operator: 'notEquals', label: 'Not on' },
    { operator: 'lessThan', label: 'Before' },
    { operator: 'greaterThan', label: 'After' },
    { operator: 'between', label: 'Between' },
    { operator: 'today', label: 'Today' },
    { operator: 'yesterday', label: 'Yesterday' },
    { operator: 'last7Days', label: 'Last 7 days' },
    { operator: 'last30Days', label: 'Last 30 days' },
    { operator: 'thisWeek', label: 'This week' },
    { operator: 'lastWeek', label: 'Last week' },
    { operator: 'thisMonth', label: 'This month' },
    { operator: 'lastMonth', label: 'Last month' },
    { operator: 'thisYear', label: 'This year' },
    { operator: 'lastYear', label: 'Last year' },
    ...BLANK_OPERATORS,
  ],
};

const StyledRow = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[1]};
`;

const StyledInputs = styled.div`
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
`;

const StyledSelect = styled.select`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${themeCssVariables.font.color.primary};
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.md};
  padding: ${themeCssVariables.spacing[1]};
`;

const StyledInput = styled.input`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  color: ${themeCssVariables.font.color.primary};
  flex: 1;
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.md};
  min-width: 0;
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[2]};
`;

const StyledJoin = styled.div`
  color: ${themeCssVariables.font.color.primary};
  display: flex;
  font-size: ${themeCssVariables.font.size.sm};
  gap: ${themeCssVariables.spacing[3]};

  label {
    align-items: center;
    cursor: pointer;
    display: flex;
    gap: ${themeCssVariables.spacing[1]};
  }

  input {
    margin: 0;
  }
`;

type ConditionRowProps = {
  label: string;
  valueType: OutreachColumnValueType;
  condition: OutreachFilterCondition;
  shouldFocus?: boolean;
  onChange: (condition: OutreachFilterCondition) => void;
};

const ConditionRow = ({
  label,
  valueType,
  condition,
  shouldFocus = false,
  onChange,
}: ConditionRowProps) => {
  const typeOperators = OPERATORS_BY_TYPE[valueType];
  // A filter the agent set may use an operator this column type does not list
  const operators = typeOperators.some(
    ({ operator }) => operator === condition.operator,
  )
    ? typeOperators
    : [
        ...typeOperators,
        ...Object.values(OPERATORS_BY_TYPE)
          .flat()
          .filter(({ operator }) => operator === condition.operator)
          .slice(0, 1),
      ];
  const isRank =
    condition.operator === 'top' || condition.operator === 'bottom';
  const inputType = isRank ? 'number' : valueType === 'date' ? 'date' : 'text';
  const isBetween = condition.operator === 'between';

  return (
    <StyledRow>
      <StyledSelect
        aria-label={`${label} condition`}
        value={condition.operator}
        onChange={(event) => {
          const operator = event.target.value as OutreachFilterOperator;

          onChange({
            ...condition,
            operator,
            value:
              operator === 'top' || operator === 'bottom'
                ? '10'
                : condition.value,
          });
        }}
      >
        {operators.map(({ operator, label: operatorLabel }) => (
          <option key={operator} value={operator}>
            {operatorLabel}
          </option>
        ))}
      </StyledSelect>
      {!isOutreachOperatorWithoutValue(condition.operator) && (
        <StyledInputs>
          <StyledInput
            autoFocus={shouldFocus}
            type={inputType}
            min={isRank ? 1 : undefined}
            aria-label={`${label} value`}
            placeholder={isBetween ? 'From' : 'Value'}
            value={condition.value}
            onChange={(event) =>
              onChange({ ...condition, value: event.target.value })
            }
          />
          {isBetween && (
            <StyledInput
              type={inputType}
              aria-label={`${label} upper value`}
              placeholder="To"
              value={condition.valueTo ?? ''}
              onChange={(event) =>
                onChange({ ...condition, valueTo: event.target.value })
              }
            />
          )}
        </StyledInputs>
      )}
    </StyledRow>
  );
};

type OutreachColumnConditionFilterProps = {
  valueType: OutreachColumnValueType;
  firstCondition: OutreachFilterCondition;
  secondCondition: OutreachFilterCondition;
  join: 'and' | 'or';
  onFirstConditionChange: (condition: OutreachFilterCondition) => void;
  onSecondConditionChange: (condition: OutreachFilterCondition) => void;
  onJoinChange: (join: 'and' | 'or') => void;
};

export const OutreachColumnConditionFilter = ({
  valueType,
  firstCondition,
  secondCondition,
  join,
  onFirstConditionChange,
  onSecondConditionChange,
  onJoinChange,
}: OutreachColumnConditionFilterProps) => (
  <>
    <ConditionRow
      label="First"
      valueType={valueType}
      condition={firstCondition}
      shouldFocus
      onChange={onFirstConditionChange}
    />
    <StyledJoin role="radiogroup" aria-label="Combine conditions">
      <label>
        <input
          type="radio"
          name="outreach-filter-join"
          checked={join === 'and'}
          onChange={() => onJoinChange('and')}
        />
        And
      </label>
      <label>
        <input
          type="radio"
          name="outreach-filter-join"
          checked={join === 'or'}
          onChange={() => onJoinChange('or')}
        />
        Or
      </label>
    </StyledJoin>
    <ConditionRow
      label="Second"
      valueType={valueType}
      condition={secondCondition}
      onChange={onSecondConditionChange}
    />
  </>
);
