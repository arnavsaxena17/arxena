import { styled } from '@linaria/react';
import { type KeyboardEvent, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  IconEyeOff,
  IconFilterOff,
  IconSortAscending,
  IconSortDescending,
  IconX,
} from 'twenty-ui/icon';
import { MenuItem } from 'twenty-ui/navigation';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { OutreachColumnConditionFilter } from '@/outreach-home/components/record-table/OutreachColumnConditionFilter';
import { OutreachColumnValueFilter } from '@/outreach-home/components/record-table/OutreachColumnValueFilter';
import {
  type OutreachColumnFilter,
  type OutreachColumnValueType,
  type OutreachFilterCondition,
  createOutreachFilterMatcher,
  createOutreachValueSearchMatcher,
  detectOutreachColumnValueType,
  getOutreachFilterValueOptions,
  isOutreachConditionComplete,
} from '@/outreach-home/utils/outreachColumnFilter';
import { type OutreachSortLevel } from '@/outreach-home/utils/outreachTableSort';

const MENU_WIDTH = 300;
const MENU_MAX_HEIGHT = 640;
const VIEWPORT_MARGIN = 8;

const StyledMenu = styled.div`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.md};
  box-shadow: ${themeCssVariables.boxShadow.strong};
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  font-family: ${themeCssVariables.font.family};
  overflow-y: auto;
  position: fixed;
  width: ${MENU_WIDTH}px;
  z-index: 30;
`;

const StyledSection = styled.div`
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  padding: ${themeCssVariables.spacing[1]};
`;

const StyledFilterSection = styled.div`
  display: flex;
  flex-direction: column;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]} ${themeCssVariables.spacing[2]} 0;
`;

const StyledModes = styled.div`
  background: ${themeCssVariables.background.tertiary};
  border-radius: ${themeCssVariables.border.radius.sm};
  display: flex;
  padding: 2px;
`;

const StyledMode = styled.button<{ isActive: boolean }>`
  background: ${({ isActive }) =>
    isActive ? themeCssVariables.background.primary : 'transparent'};
  border: none;
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${({ isActive }) =>
    isActive
      ? themeCssVariables.font.color.primary
      : themeCssVariables.font.color.tertiary};
  cursor: pointer;
  flex: 1;
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.sm};
  font-weight: ${themeCssVariables.font.weight.medium};
  padding: ${themeCssVariables.spacing[1]};
`;

// Stays in view when a short window makes the menu scroll
const StyledFooter = styled.div`
  align-items: center;
  background: ${themeCssVariables.background.primary};
  bottom: 0;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
  padding: ${themeCssVariables.spacing[2]} 0;
  position: sticky;
`;

const StyledMatchCount = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  flex: 1;
  font-size: ${themeCssVariables.font.size.sm};
`;

const StyledFooterButton = styled.button<{ isPrimary?: boolean }>`
  background: ${({ isPrimary }) =>
    isPrimary
      ? themeCssVariables.color.blue
      : themeCssVariables.background.primary};
  border: 1px solid
    ${({ isPrimary }) =>
      isPrimary
        ? themeCssVariables.color.blue
        : themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  color: ${({ isPrimary }) =>
    isPrimary
      ? themeCssVariables.font.color.inverted
      : themeCssVariables.font.color.primary};
  cursor: pointer;
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.sm};
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[3]};

  &:disabled {
    cursor: not-allowed;
    opacity: 0.5;
  }
`;

const SORT_LABELS: Record<
  OutreachColumnValueType,
  Record<OutreachSortLevel['direction'], string>
> = {
  text: { asc: 'Sort A to Z', desc: 'Sort Z to A' },
  number: { asc: 'Sort smallest to largest', desc: 'Sort largest to smallest' },
  date: { asc: 'Sort oldest to newest', desc: 'Sort newest to oldest' },
};

const CONDITION_MODE_LABELS: Record<OutreachColumnValueType, string> = {
  text: 'Text filters',
  number: 'Number filters',
  date: 'Date filters',
};

const getEmptyCondition = (
  valueType: OutreachColumnValueType,
): OutreachFilterCondition => ({
  operator:
    valueType === 'text'
      ? 'contains'
      : valueType === 'number'
        ? 'greaterThan'
        : 'equals',
  value: '',
});

type OutreachRecordTableColumnMenuProps = {
  columnId: string;
  columnLabel: string;
  // Cells of the rows the other columns' filters let through
  cellTexts: string[];
  valueType?: OutreachColumnValueType;
  filter: OutreachColumnFilter | undefined;
  sortLevels: OutreachSortLevel[];
  canHide: boolean;
  top: number;
  left: number;
  onSort: (
    direction: OutreachSortLevel['direction'],
    options: { keepOthers: boolean },
  ) => void;
  onClearSort: () => void;
  onHide: () => void;
  onFilterChange: (filter: OutreachColumnFilter | null) => void;
  onClose: () => void;
};

export const OutreachRecordTableColumnMenu = ({
  columnId,
  columnLabel,
  cellTexts,
  valueType: declaredValueType,
  filter,
  sortLevels,
  canHide,
  top,
  left,
  onSort,
  onClearSort,
  onHide,
  onFilterChange,
  onClose,
}: OutreachRecordTableColumnMenuProps) => {
  // Many number and date columns arrive as text, so look at the data too
  const valueType = useMemo(
    () =>
      declaredValueType === 'number' || declaredValueType === 'date'
        ? declaredValueType
        : detectOutreachColumnValueType(cellTexts),
    [cellTexts, declaredValueType],
  );
  const options = useMemo(
    () => getOutreachFilterValueOptions(cellTexts),
    [cellTexts],
  );

  const [mode, setMode] = useState<OutreachColumnFilter['kind']>(
    filter?.kind ?? 'values',
  );
  const [searchText, setSearchText] = useState('');
  // null means every value, including ones that arrive while the menu is open
  const [selectedValues, setSelectedValues] = useState<Set<string> | null>(() =>
    filter?.kind === 'values' ? new Set(filter.values) : null,
  );
  // A search starts with all its results checked and is tracked on its own, so
  // it only touches the selection when applied
  const [uncheckedResults, setUncheckedResults] = useState<Set<string>>(
    new Set(),
  );
  const [isAddingToSelection, setIsAddingToSelection] = useState(false);

  const [firstCondition, setFirstCondition] = useState<OutreachFilterCondition>(
    filter?.kind === 'condition'
      ? {
          operator: filter.operator,
          value: filter.value,
          valueTo: filter.valueTo,
        }
      : getEmptyCondition(valueType),
  );
  const [secondCondition, setSecondCondition] =
    useState<OutreachFilterCondition>(
      (filter?.kind === 'condition' ? filter.secondCondition : undefined) ??
        getEmptyCondition(valueType),
    );
  const [join, setJoin] = useState<'and' | 'or'>(
    (filter?.kind === 'condition' ? filter.join : undefined) ?? 'and',
  );

  const isSearching = searchText.trim() !== '';
  const shownOptions = useMemo(() => {
    if (!isSearching) {
      return options;
    }

    const matchesSearch = createOutreachValueSearchMatcher(searchText);

    return options.filter((option) => matchesSearch(option.label));
  }, [isSearching, options, searchText]);

  const isValueChecked = (value: string) =>
    isSearching
      ? !uncheckedResults.has(value)
      : selectedValues === null || selectedValues.has(value);

  const handleToggleValue = (value: string) => {
    const toggle = (values: Set<string>) => {
      const nextValues = new Set(values);

      if (!nextValues.delete(value)) {
        nextValues.add(value);
      }

      return nextValues;
    };

    if (isSearching) {
      setUncheckedResults(toggle);
      return;
    }

    setSelectedValues((previous) =>
      toggle(previous ?? new Set(options.map((option) => option.value))),
    );
  };

  const handleToggleAll = (isChecked: boolean) => {
    if (isSearching) {
      setUncheckedResults(
        new Set(isChecked ? [] : shownOptions.map((option) => option.value)),
      );
      return;
    }

    setSelectedValues(isChecked ? null : new Set());
  };

  const buildValuesFilter = (): OutreachColumnFilter | null => {
    let nextValues = selectedValues;

    if (isSearching) {
      const checkedResults = shownOptions
        .map((option) => option.value)
        .filter((value) => !uncheckedResults.has(value));

      nextValues = new Set(checkedResults);

      if (isAddingToSelection) {
        const shownValues = new Set(shownOptions.map((option) => option.value));
        const keptValues = [
          ...(selectedValues ?? options.map((option) => option.value)),
        ].filter((value) => !shownValues.has(value));

        nextValues = new Set([...keptValues, ...checkedResults]);
      }
    }

    // Checking everything on offer is the same as not filtering
    if (
      nextValues === null ||
      (nextValues.size === options.length &&
        options.every((option) => nextValues.has(option.value)))
    ) {
      return null;
    }

    return { columnId, kind: 'values', values: [...nextValues] };
  };

  const buildConditionFilter = (): OutreachColumnFilter => ({
    columnId,
    kind: 'condition',
    ...firstCondition,
    ...(isOutreachConditionComplete(secondCondition)
      ? { join, secondCondition }
      : {}),
  });

  const draftFilter =
    mode === 'values' ? buildValuesFilter() : buildConditionFilter();
  const isDraftComplete =
    mode === 'values' || isOutreachConditionComplete(firstCondition);
  const matchCount =
    draftFilter === null || !isDraftComplete
      ? cellTexts.length
      : cellTexts.filter(createOutreachFilterMatcher(draftFilter, cellTexts))
          .length;
  const canApply = isDraftComplete && matchCount > 0;

  const handleApply = () => {
    if (!canApply) {
      return;
    }

    onFilterChange(draftFilter);
    onClose();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // Typing here must not reach the page's keyboard shortcuts
    event.stopPropagation();

    if (event.key === 'Escape') {
      onClose();
    } else if (
      event.key === 'Enter' &&
      !event.nativeEvent.isComposing &&
      event.target instanceof HTMLInputElement
    ) {
      event.preventDefault();
      handleApply();
    }
  };

  const sortDirection = sortLevels.find(
    (level) => level.columnId === columnId,
  )?.direction;
  const hasOtherSortLevels = sortLevels.some(
    (level) => level.columnId !== columnId,
  );
  const sortLabels = SORT_LABELS[valueType];

  const handleSort = (
    direction: OutreachSortLevel['direction'],
    keepOthers: boolean,
  ) => {
    onSort(direction, { keepOthers });
    onClose();
  };

  // Opens upwards only as far as needed to stay on screen
  const menuTop = Math.max(
    VIEWPORT_MARGIN,
    Math.min(top, window.innerHeight - MENU_MAX_HEIGHT - VIEWPORT_MARGIN),
  );
  const menuLeft = Math.max(
    VIEWPORT_MARGIN,
    Math.min(left, window.innerWidth - MENU_WIDTH - VIEWPORT_MARGIN),
  );

  // Rendered on the body: inside the sticky header cell, other headers and the
  // table's scroll area would cover it
  return createPortal(
    <StyledMenu
      role="dialog"
      aria-label={`Sort and filter ${columnLabel}`}
      style={{
        left: menuLeft,
        maxHeight: `min(${MENU_MAX_HEIGHT}px, calc(100vh - ${2 * VIEWPORT_MARGIN}px))`,
        top: menuTop,
      }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={handleKeyDown}
    >
      <StyledSection>
        <MenuItem
          LeftIcon={IconSortAscending}
          text={sortLabels.asc}
          focused={sortDirection === 'asc'}
          onClick={() => handleSort('asc', false)}
        />
        <MenuItem
          LeftIcon={IconSortDescending}
          text={sortLabels.desc}
          focused={sortDirection === 'desc'}
          onClick={() => handleSort('desc', false)}
        />
        {hasOtherSortLevels && (
          <>
            <MenuItem
              LeftIcon={IconSortAscending}
              text={sortLabels.asc.replace('Sort', 'Then sort')}
              onClick={() => handleSort('asc', true)}
            />
            <MenuItem
              LeftIcon={IconSortDescending}
              text={sortLabels.desc.replace('Sort', 'Then sort')}
              onClick={() => handleSort('desc', true)}
            />
          </>
        )}
        {sortDirection !== undefined && (
          <MenuItem
            LeftIcon={IconX}
            text="Clear sort"
            onClick={() => {
              onClearSort();
              onClose();
            }}
          />
        )}
      </StyledSection>
      <StyledSection>
        <MenuItem
          LeftIcon={IconFilterOff}
          text={`Clear filter from "${columnLabel}"`}
          disabled={filter === undefined}
          onClick={() => {
            onFilterChange(null);
            onClose();
          }}
        />
        {canHide && (
          <MenuItem LeftIcon={IconEyeOff} text="Hide column" onClick={onHide} />
        )}
      </StyledSection>
      <StyledFilterSection>
        <StyledModes>
          <StyledMode
            type="button"
            isActive={mode === 'values'}
            aria-pressed={mode === 'values'}
            onClick={() => setMode('values')}
          >
            Values
          </StyledMode>
          <StyledMode
            type="button"
            isActive={mode === 'condition'}
            aria-pressed={mode === 'condition'}
            onClick={() => setMode('condition')}
          >
            {CONDITION_MODE_LABELS[valueType]}
          </StyledMode>
        </StyledModes>
        {mode === 'values' ? (
          <OutreachColumnValueFilter
            searchText={searchText}
            onSearchTextChange={(nextSearchText) => {
              setSearchText(nextSearchText);
              setUncheckedResults(new Set());
            }}
            options={shownOptions}
            isValueChecked={isValueChecked}
            onToggleValue={handleToggleValue}
            onToggleAll={handleToggleAll}
            isAddingToSelection={isAddingToSelection}
            onAddingToSelectionChange={setIsAddingToSelection}
          />
        ) : (
          <OutreachColumnConditionFilter
            valueType={valueType}
            firstCondition={firstCondition}
            secondCondition={secondCondition}
            join={join}
            onFirstConditionChange={setFirstCondition}
            onSecondConditionChange={setSecondCondition}
            onJoinChange={setJoin}
          />
        )}
        <StyledFooter>
          <StyledMatchCount role="status">
            {isDraftComplete
              ? `${matchCount.toLocaleString()} ${matchCount === 1 ? 'row' : 'rows'}`
              : ''}
          </StyledMatchCount>
          <StyledFooterButton type="button" onClick={onClose}>
            Cancel
          </StyledFooterButton>
          <StyledFooterButton
            type="button"
            isPrimary
            disabled={!canApply}
            onClick={handleApply}
          >
            OK
          </StyledFooterButton>
        </StyledFooter>
      </StyledFilterSection>
    </StyledMenu>,
    document.body,
  );
};
