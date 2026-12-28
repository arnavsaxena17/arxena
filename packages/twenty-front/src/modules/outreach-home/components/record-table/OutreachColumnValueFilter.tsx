import { styled } from '@linaria/react';
import { useState } from 'react';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { type OutreachFilterValueOption } from '@/outreach-home/utils/outreachColumnFilter';

// A column can hold thousands of distinct values, so only the ones in view
// are mounted. Every row has this fixed height.
const OPTION_HEIGHT = 26;
const LIST_HEIGHT = 208;
const OPTION_OVERSCAN = 5;

const StyledSearchInput = styled.input`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.border.color.medium};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  color: ${themeCssVariables.font.color.primary};
  flex-shrink: 0;
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.md};
  padding: ${themeCssVariables.spacing[1]} ${themeCssVariables.spacing[2]};
  width: 100%;
`;

const StyledList = styled.div`
  border: 1px solid ${themeCssVariables.border.color.light};
  border-radius: ${themeCssVariables.border.radius.sm};
  overflow-x: hidden;
  overflow-y: auto;
`;

const StyledOption = styled.label`
  align-items: center;
  box-sizing: border-box;
  color: ${themeCssVariables.font.color.primary};
  cursor: pointer;
  display: flex;
  font-size: ${themeCssVariables.font.size.sm};
  gap: ${themeCssVariables.spacing[2]};
  height: ${OPTION_HEIGHT}px;
  padding: 0 ${themeCssVariables.spacing[2]};

  &:hover {
    background: ${themeCssVariables.background.transparent.light};
  }

  input {
    flex-shrink: 0;
    margin: 0;
  }
`;

const StyledOptionLabel = styled.span`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const StyledCount = styled.span`
  color: ${themeCssVariables.font.color.tertiary};
  flex-shrink: 0;
`;

const StyledNoMatch = styled.div`
  color: ${themeCssVariables.font.color.tertiary};
  font-size: ${themeCssVariables.font.size.sm};
  padding: ${themeCssVariables.spacing[2]};
`;

type OutreachColumnValueFilterProps = {
  searchText: string;
  onSearchTextChange: (searchText: string) => void;
  options: OutreachFilterValueOption[];
  isValueChecked: (value: string) => boolean;
  onToggleValue: (value: string) => void;
  onToggleAll: (isChecked: boolean) => void;
  isAddingToSelection: boolean;
  onAddingToSelectionChange: (isAdding: boolean) => void;
};

export const OutreachColumnValueFilter = ({
  searchText,
  onSearchTextChange,
  options,
  isValueChecked,
  onToggleValue,
  onToggleAll,
  isAddingToSelection,
  onAddingToSelectionChange,
}: OutreachColumnValueFilterProps) => {
  const [scrollTop, setScrollTop] = useState(0);
  const isSearching = searchText.trim() !== '';
  const checkedCount = options.filter((option) =>
    isValueChecked(option.value),
  ).length;
  const isAllChecked = checkedCount === options.length;

  const listHeight = options.length * OPTION_HEIGHT;
  // Rows can leave the list while it is open, before onScroll reports the clamp
  const visibleTop = Math.min(scrollTop, Math.max(0, listHeight - LIST_HEIGHT));
  const firstIndex = Math.max(
    0,
    Math.floor(visibleTop / OPTION_HEIGHT) - OPTION_OVERSCAN,
  );
  const lastIndex =
    Math.ceil((visibleTop + LIST_HEIGHT) / OPTION_HEIGHT) + OPTION_OVERSCAN;

  return (
    <>
      <StyledSearchInput
        autoFocus
        type="text"
        aria-label="Search values"
        placeholder="Search"
        title="Use * for any text and ? for any one character"
        value={searchText}
        onChange={(event) => {
          onSearchTextChange(event.target.value);
          setScrollTop(0);
        }}
      />
      {options.length === 0 ? (
        <StyledNoMatch>No matches</StyledNoMatch>
      ) : (
        <div>
          <StyledOption>
            <input
              type="checkbox"
              checked={isAllChecked}
              ref={(element) => {
                if (element) {
                  element.indeterminate = checkedCount > 0 && !isAllChecked;
                }
              }}
              onChange={() => onToggleAll(!isAllChecked)}
            />
            <StyledOptionLabel>
              {isSearching ? '(Select all search results)' : '(Select all)'}
            </StyledOptionLabel>
            <StyledCount>{options.length.toLocaleString()}</StyledCount>
          </StyledOption>
          {isSearching && (
            <StyledOption>
              <input
                type="checkbox"
                checked={isAddingToSelection}
                onChange={(event) =>
                  onAddingToSelectionChange(event.target.checked)
                }
              />
              <StyledOptionLabel>
                Add current selection to filter
              </StyledOptionLabel>
            </StyledOption>
          )}
          <StyledList
            // Remounts per search so results start at the top
            key={searchText}
            style={{ maxHeight: LIST_HEIGHT }}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            <div
              style={{
                boxSizing: 'border-box',
                height: listHeight,
                paddingTop: firstIndex * OPTION_HEIGHT,
              }}
            >
              {options.slice(firstIndex, lastIndex).map((option) => (
                <StyledOption key={option.value} title={option.label}>
                  <input
                    type="checkbox"
                    checked={isValueChecked(option.value)}
                    onChange={() => onToggleValue(option.value)}
                  />
                  <StyledOptionLabel>{option.label}</StyledOptionLabel>
                  <StyledCount>{option.count.toLocaleString()}</StyledCount>
                </StyledOption>
              ))}
            </div>
          </StyledList>
        </div>
      )}
    </>
  );
};
