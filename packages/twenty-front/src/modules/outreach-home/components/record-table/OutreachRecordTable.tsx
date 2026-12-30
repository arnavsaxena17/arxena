import { styled } from '@linaria/react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isDefined } from 'twenty-shared/utils';
import {
  IconArrowDown,
  IconArrowUp,
  IconFilter,
  IconGripVertical,
  IconPlus,
  type IconComponent,
} from 'twenty-ui/icon';
import { Checkbox, CheckboxVariant } from 'twenty-ui/input';
import { themeCssVariables } from 'twenty-ui/theme-constants';

import { RECORD_TABLE_COLUMN_MIN_WIDTH } from '@/object-record/record-table/constants/RecordTableColumnMinWidth';
import { RECORD_TABLE_ROW_HEIGHT } from '@/object-record/record-table/constants/RecordTableRowHeight';
import { OutreachRecordTableColumnMenu } from '@/outreach-home/components/record-table/OutreachRecordTableColumnMenu';
import { OutreachRecordTableHiddenFieldsMenu } from '@/outreach-home/components/record-table/OutreachRecordTableHiddenFieldsMenu';
import {
  type OutreachColumnFilter,
  type OutreachTableColumnLayout,
  filterOutreachRows,
  getOutreachCellText,
  hideColumnInLayout,
  reorderColumnInLayout,
  resizeColumnInLayout,
  resolveVisibleColumns,
  showColumnInLayout,
} from '@/outreach-home/utils/outreach-table-layout.util';
import { type OutreachColumnValueType } from '@/outreach-home/utils/outreachColumnFilter';
import {
  type OutreachSortLevel,
  applyOutreachSortLevel,
  sortOutreachRows,
} from '@/outreach-home/utils/outreachTableSort';
import {
  type OutreachRecordCard,
  OutreachRecordCardList,
} from '@/outreach-home/components/record-table/OutreachRecordCardList';
import { useIsMobile } from '@/ui/utilities/responsive/hooks/useIsMobile';

// Mirrors the Twenty RecordTable look (32px rows, light cell borders, sticky
// header + label identifier column) for outreach tab rows, which are
// partly ephemeral (Redis cache) and so cannot go through the metadata-driven
// RecordTable.

const CHECKBOX_COLUMN_WIDTH = 32;

// Tabs reach thousands of rows; rendering them all makes every sort,
// selection or click re-render the whole table. Rows have a fixed height, so
// only the window in view (plus overscan) is mounted and spacer rows keep the
// scroll height.
const ROW_OVERSCAN = 15;
// The window start moves in buckets so scrolling does not re-render per row
const WINDOW_START_BUCKET = 5;
const DEFAULT_VIEWPORT_HEIGHT = 900;

export type OutreachRecordTableColumn<TRow> = {
  id: string;
  label: string;
  Icon?: IconComponent;
  width: number;
  render: (row: TRow) => ReactNode;
  // Present only on columns whose value can be written back to the server
  edit?: {
    getValue: (row: TRow) => string;
    onSave: (row: TRow, value: string) => Promise<void>;
  };
  sortValue?: (row: TRow) => string | number | null | undefined;
  // number: sorted numerically and filtered with comparison operators
  // date: ISO text, filtered by day
  valueType?: OutreachColumnValueType;
  // Off until the user adds it from Hidden fields
  isHiddenByDefault?: boolean;
};

const StyledScrollContainer = styled.div`
  flex: 1;
  min-height: 0;
  overflow: auto;
`;

const StyledTable = styled.table`
  border-collapse: separate;
  border-spacing: 0;
  table-layout: fixed;
`;

const StyledHeaderCell = styled.th<{ isSortable: boolean }>`
  background: ${themeCssVariables.background.primary};
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  border-right: 1px solid ${themeCssVariables.border.color.light};
  color: ${themeCssVariables.font.color.tertiary};
  cursor: ${({ isSortable }) => (isSortable ? 'pointer' : 'default')};
  font-weight: ${themeCssVariables.font.weight.medium};
  height: ${RECORD_TABLE_ROW_HEIGHT}px;
  padding: 0;
  position: sticky;
  text-align: left;
  top: 0;
  user-select: none;
  z-index: 2;

  &:hover {
    background: ${({ isSortable }) =>
      isSortable
        ? themeCssVariables.background.secondary
        : themeCssVariables.background.primary};
  }

  &[data-sticky='true'] {
    left: ${CHECKBOX_COLUMN_WIDTH}px;
    z-index: 3;
  }

  &[data-checkbox='true'] {
    left: 0;
    z-index: 3;
  }
`;

const StyledHeaderContent = styled.div`
  align-items: center;
  display: flex;
  gap: ${themeCssVariables.spacing[1]};
  height: ${RECORD_TABLE_ROW_HEIGHT}px;
  overflow: hidden;
  padding: 0 ${themeCssVariables.spacing[2]};
  white-space: nowrap;
`;

const StyledHeaderLabel = styled.span`
  overflow: hidden;
  text-overflow: ellipsis;
`;

const StyledHeaderButton = styled.button`
  align-items: center;
  background: transparent;
  border: none;
  color: inherit;
  cursor: pointer;
  display: flex;
  flex: 1;
  font: inherit;
  gap: ${themeCssVariables.spacing[1]};
  min-width: 0;
  padding: 0;
`;

const StyledGrip = styled.span`
  color: ${themeCssVariables.font.color.light};
  cursor: grab;
  display: flex;
  flex-shrink: 0;
`;

const StyledIconButton = styled.button<{ isActive?: boolean }>`
  align-items: center;
  background: transparent;
  border: none;
  color: ${({ isActive }) =>
    isActive
      ? themeCssVariables.color.blue
      : themeCssVariables.font.color.tertiary};
  cursor: pointer;
  display: flex;
  flex-shrink: 0;
  padding: 0;
`;

const StyledResizeHandle = styled.div`
  bottom: 0;
  cursor: col-resize;
  position: absolute;
  right: -1px;
  top: 0;
  width: 8px;
  z-index: 1;
`;

const StyledAddHeaderCell = styled.th`
  background: ${themeCssVariables.background.primary};
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  position: sticky;
  top: 0;
  width: 32px;
  z-index: 2;
`;

const StyledSortIcon = styled.span`
  color: ${themeCssVariables.font.color.secondary};
  display: flex;
  margin-left: auto;
`;

const StyledRow = styled.tr<{ isSelected: boolean; isActive: boolean }>`
  cursor: pointer;

  & > td {
    background: ${({ isSelected, isActive }) =>
      isSelected || isActive
        ? themeCssVariables.accent.quaternary
        : themeCssVariables.background.primary};
  }

  &:hover > td {
    background: ${({ isSelected, isActive }) =>
      isSelected || isActive
        ? themeCssVariables.accent.quaternary
        : themeCssVariables.background.secondary};
  }
`;

const StyledCell = styled.td`
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  border-right: 1px solid ${themeCssVariables.border.color.light};
  color: ${themeCssVariables.font.color.primary};
  height: ${RECORD_TABLE_ROW_HEIGHT}px;
  max-height: ${RECORD_TABLE_ROW_HEIGHT}px;
  overflow: hidden;
  padding: 0 ${themeCssVariables.spacing[2]};
  text-overflow: ellipsis;
  white-space: nowrap;

  &[data-sticky='true'] {
    left: ${CHECKBOX_COLUMN_WIDTH}px;
    position: sticky;
    z-index: 1;
  }

  &[data-checkbox='true'] {
    left: 0;
    padding: 0;
    position: sticky;
    z-index: 1;
  }
`;

const StyledCellInput = styled.input`
  background: ${themeCssVariables.background.primary};
  border: 1px solid ${themeCssVariables.color.blue};
  border-radius: ${themeCssVariables.border.radius.sm};
  box-sizing: border-box;
  color: ${themeCssVariables.font.color.primary};
  font-family: inherit;
  font-size: ${themeCssVariables.font.size.md};
  height: calc(${RECORD_TABLE_ROW_HEIGHT}px - 6px);
  outline: none;
  padding: 0 ${themeCssVariables.spacing[1]};
  width: 100%;
`;

const StyledCheckboxContainer = styled.div`
  align-items: center;
  display: flex;
  height: ${RECORD_TABLE_ROW_HEIGHT}px;
  justify-content: center;
`;

const StyledFillerCell = styled.td`
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  width: 100%;
`;

const StyledFillerHeaderCell = styled.th`
  background: ${themeCssVariables.background.primary};
  border-bottom: 1px solid ${themeCssVariables.border.color.light};
  position: sticky;
  top: 0;
  width: 100%;
  z-index: 2;
`;

type OutreachRecordTableProps<TRow> = {
  rows: TRow[];
  columns: OutreachRecordTableColumn<TRow>[];
  getRowId: (row: TRow) => string;
  selectedRowIds: string[];
  activeRowId?: string | null;
  onSelectedRowIdsChange: (rowIds: string[]) => void;
  onRowClick?: (row: TRow) => void;
  // When set, phones get a card list instead of the wide table
  getMobileCard?: (row: TRow) => OutreachRecordCard;
  columnLayout?: OutreachTableColumnLayout[] | null;
  onColumnLayoutChange?: (layout: OutreachTableColumnLayout[]) => void;
  columnFilters?: OutreachColumnFilter[];
  onColumnFiltersChange?: (filters: OutreachColumnFilter[]) => void;
  // The sort on load. It has no effect while its column is not in the table.
  // Pass a stable reference.
  defaultSort?: OutreachSortLevel;
  // A sort set from outside (the agent). A new key applies it; an empty
  // columnId goes back to the default sort.
  externalSort?: {
    columnId: string;
    direction: 'asc' | 'desc';
    key: string;
  } | null;
};

export const OutreachRecordTable = <TRow,>({
  rows,
  columns,
  getRowId,
  selectedRowIds,
  activeRowId,
  onSelectedRowIdsChange,
  onRowClick,
  getMobileCard,
  columnLayout = null,
  onColumnLayoutChange,
  columnFilters = [],
  onColumnFiltersChange,
  defaultSort,
  externalSort = null,
}: OutreachRecordTableProps<TRow>) => {
  const isMobile = useIsMobile();
  const [sortLevels, setSortLevels] = useState<OutreachSortLevel[]>([]);

  useEffect(() => {
    const nextSort =
      isDefined(externalSort) && externalSort.columnId !== ''
        ? {
            columnId: externalSort.columnId,
            direction: externalSort.direction,
          }
        : defaultSort;

    setSortLevels(isDefined(nextSort) ? [nextSort] : []);
  }, [defaultSort, externalSort]);
  const [openMenuColumnId, setOpenMenuColumnId] = useState<string | null>(null);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [draggedColumnId, setDraggedColumnId] = useState<string | null>(null);
  const [editingCell, setEditingCell] = useState<{
    rowId: string;
    columnId: string;
    draft: string;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

  const handleScroll = useCallback(() => {
    const nextScrollTop = scrollContainerRef.current?.scrollTop ?? 0;
    const nextBucket = Math.floor(
      nextScrollTop / RECORD_TABLE_ROW_HEIGHT / WINDOW_START_BUCKET,
    );

    setScrollTop((previous) =>
      Math.floor(previous / RECORD_TABLE_ROW_HEIGHT / WINDOW_START_BUCKET) ===
      nextBucket
        ? previous
        : nextScrollTop,
    );
  }, []);

  const visibleColumns = useMemo(
    () => resolveVisibleColumns(columns, columnLayout, rows),
    [columnLayout, columns, rows],
  );

  const hiddenColumns = useMemo(() => {
    const visibleIds = new Set(visibleColumns.map((column) => column.id));

    return columns.filter((column) => !visibleIds.has(column.id));
  }, [columns, visibleColumns]);

  const filteredRows = useMemo(
    () => filterOutreachRows(rows, columns, columnFilters),
    [columnFilters, columns, rows],
  );

  useEffect(() => {
    if (!openMenuColumnId && !addMenuOpen) {
      return;
    }

    const closeMenu = () => {
      setOpenMenuColumnId(null);
      setAddMenuOpen(false);
    };

    window.addEventListener('mousedown', closeMenu);

    return () => window.removeEventListener('mousedown', closeMenu);
  }, [addMenuOpen, openMenuColumnId]);

  const hasScrollContainer = !(isMobile && isDefined(getMobileCard));

  useEffect(() => {
    const container = scrollContainerRef.current;

    if (!isDefined(container) || typeof ResizeObserver === 'undefined') {
      return;
    }

    const observer = new ResizeObserver(() =>
      setViewportHeight(container.clientHeight),
    );

    observer.observe(container);
    setViewportHeight(container.clientHeight);

    return () => observer.disconnect();
  }, [hasScrollContainer]);

  const sortedRows = useMemo(
    () => sortOutreachRows(filteredRows, visibleColumns, sortLevels),
    [filteredRows, sortLevels, visibleColumns],
  );

  const openMenuColumn = visibleColumns.find(
    (column) => column.id === openMenuColumnId,
  );

  // Like Excel, the menu offers only what the other columns' filters leave
  const openMenuCellTexts = useMemo(() => {
    if (!isDefined(openMenuColumn)) {
      return [];
    }

    return filterOutreachRows(
      rows,
      columns,
      columnFilters.filter((filter) => filter.columnId !== openMenuColumn.id),
    ).map((row) => getOutreachCellText(openMenuColumn, row));
  }, [columnFilters, columns, openMenuColumn, rows]);

  const selectedRowIdSet = useMemo(
    () => new Set(selectedRowIds),
    [selectedRowIds],
  );

  const visibleRowIds = useMemo(
    () => sortedRows.map(getRowId),
    [getRowId, sortedRows],
  );
  const selectedVisibleCount = visibleRowIds.filter((rowId) =>
    selectedRowIdSet.has(rowId),
  ).length;
  const isAllSelected =
    visibleRowIds.length > 0 && selectedVisibleCount === visibleRowIds.length;
  const isPartiallySelected = selectedVisibleCount > 0 && !isAllSelected;

  const handleToggleAll = () => {
    onSelectedRowIdsChange(isAllSelected ? [] : visibleRowIds);
  };

  const handleToggleRow = (rowId: string) => {
    onSelectedRowIdsChange(
      selectedRowIdSet.has(rowId)
        ? selectedRowIds.filter((selectedRowId) => selectedRowId !== rowId)
        : [...selectedRowIds, rowId],
    );
  };

  const handleHeaderClick = (column: OutreachRecordTableColumn<TRow>) => {
    if (!isDefined(column.sortValue)) {
      return;
    }

    setSortLevels((previous) => {
      const isOnlyLevel =
        previous.length === 1 && previous[0].columnId === column.id;

      if (!isOnlyLevel) {
        return [{ columnId: column.id, direction: 'asc' }];
      }

      return previous[0].direction === 'asc'
        ? [{ columnId: column.id, direction: 'desc' }]
        : [];
    });
  };

  if (isMobile && isDefined(getMobileCard)) {
    return (
      <OutreachRecordCardList
        rows={sortedRows}
        getRowId={getRowId}
        getCard={getMobileCard}
        selectedRowIds={selectedRowIds}
        activeRowId={activeRowId}
        onSelectedRowIdsChange={onSelectedRowIdsChange}
        onRowClick={onRowClick}
      />
    );
  }

  const firstVisibleIndex = Math.max(
    0,
    Math.floor((scrollTop - RECORD_TABLE_ROW_HEIGHT) / RECORD_TABLE_ROW_HEIGHT),
  );
  const windowStart =
    Math.max(
      0,
      Math.floor(firstVisibleIndex / WINDOW_START_BUCKET) * WINDOW_START_BUCKET,
    ) - ROW_OVERSCAN;
  const clampedWindowStart = Math.max(0, windowStart);
  const windowEnd = Math.min(
    sortedRows.length,
    firstVisibleIndex +
      Math.ceil(viewportHeight / RECORD_TABLE_ROW_HEIGHT) +
      WINDOW_START_BUCKET +
      ROW_OVERSCAN,
  );
  const windowedRows = sortedRows.slice(clampedWindowStart, windowEnd);
  const topSpacerHeight = clampedWindowStart * RECORD_TABLE_ROW_HEIGHT;
  const bottomSpacerHeight =
    Math.max(0, sortedRows.length - windowEnd) * RECORD_TABLE_ROW_HEIGHT;
  const columnSpan = visibleColumns.length + 3;

  const tableWidth =
    CHECKBOX_COLUMN_WIDTH +
    visibleColumns.reduce((total, column) => total + column.width, 0) +
    32;

  return (
    <StyledScrollContainer ref={scrollContainerRef} onScroll={handleScroll}>
      <StyledTable style={{ width: tableWidth }}>
        <colgroup>
          <col style={{ width: CHECKBOX_COLUMN_WIDTH }} />
          {visibleColumns.map((column) => (
            <col key={column.id} style={{ width: column.width }} />
          ))}
          <col style={{ width: 32 }} />
          <col />
        </colgroup>
        <thead>
          <tr>
            <StyledHeaderCell isSortable={false} data-checkbox="true">
              <StyledCheckboxContainer>
                <Checkbox
                  checked={isAllSelected}
                  indeterminate={isPartiallySelected}
                  onChange={handleToggleAll}
                  variant={CheckboxVariant.Primary}
                  aria-label="Select all rows"
                />
              </StyledCheckboxContainer>
            </StyledHeaderCell>
            {visibleColumns.map((column, columnIndex) => {
              const ColumnIcon = column.Icon;
              const columnFilter = columnFilters.find(
                (filter) => filter.columnId === column.id,
              );
              const sortLevelIndex = sortLevels.findIndex(
                (level) => level.columnId === column.id,
              );

              return (
                <StyledHeaderCell
                  key={column.id}
                  isSortable={false}
                  data-sticky={columnIndex === 0 ? 'true' : undefined}
                  onDragOver={(event) => {
                    if (column.id !== 'name') {
                      event.preventDefault();
                    }
                  }}
                  onDrop={() => {
                    if (
                      !draggedColumnId ||
                      draggedColumnId === column.id ||
                      !onColumnLayoutChange
                    ) {
                      return;
                    }

                    onColumnLayoutChange(
                      reorderColumnInLayout(
                        columns,
                        columnLayout,
                        draggedColumnId,
                        column.id,
                      ),
                    );
                    setDraggedColumnId(null);
                  }}
                >
                  <StyledResizeHandle
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      const startX = event.clientX;
                      const startWidth = column.width;

                      const handlePointerMove = (moveEvent: PointerEvent) => {
                        const nextWidth = Math.max(
                          RECORD_TABLE_COLUMN_MIN_WIDTH,
                          startWidth + moveEvent.clientX - startX,
                        );

                        onColumnLayoutChange?.(
                          resizeColumnInLayout(
                            columns,
                            columnLayout,
                            column.id,
                            nextWidth,
                          ),
                        );
                      };
                      const handlePointerUp = () => {
                        window.removeEventListener(
                          'pointermove',
                          handlePointerMove,
                        );
                        window.removeEventListener(
                          'pointerup',
                          handlePointerUp,
                        );
                      };

                      window.addEventListener('pointermove', handlePointerMove);
                      window.addEventListener('pointerup', handlePointerUp);
                    }}
                  />
                  <StyledHeaderContent>
                    {column.id !== 'name' && (
                      <StyledGrip
                        draggable
                        aria-label={`Reorder ${column.label}`}
                        onDragStart={() => setDraggedColumnId(column.id)}
                        onDragEnd={() => setDraggedColumnId(null)}
                      >
                        <IconGripVertical size={14} />
                      </StyledGrip>
                    )}
                    <StyledHeaderButton
                      type="button"
                      onClick={() => handleHeaderClick(column)}
                    >
                      {isDefined(ColumnIcon) && (
                        <ColumnIcon size={16} stroke={1.6} />
                      )}
                      <StyledHeaderLabel>{column.label}</StyledHeaderLabel>
                      {sortLevelIndex >= 0 && (
                        <StyledSortIcon>
                          {sortLevels[sortLevelIndex].direction === 'asc' ? (
                            <IconArrowUp size={14} />
                          ) : (
                            <IconArrowDown size={14} />
                          )}
                          {sortLevels.length > 1 && sortLevelIndex + 1}
                        </StyledSortIcon>
                      )}
                    </StyledHeaderButton>
                    <StyledIconButton
                      type="button"
                      isActive={isDefined(columnFilter)}
                      aria-label={`Filter ${column.label}`}
                      onMouseDown={(event) => event.stopPropagation()}
                      onClick={(event) => {
                        event.stopPropagation();
                        const rect =
                          event.currentTarget.getBoundingClientRect();

                        setAddMenuOpen(false);
                        setMenuPosition({
                          top: rect.bottom,
                          left: rect.left,
                        });
                        setOpenMenuColumnId((current) =>
                          current === column.id ? null : column.id,
                        );
                      }}
                    >
                      <IconFilter size={14} />
                    </StyledIconButton>
                  </StyledHeaderContent>
                </StyledHeaderCell>
              );
            })}
            <StyledAddHeaderCell>
              <StyledIconButton
                type="button"
                aria-label="Add column"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();

                  setOpenMenuColumnId(null);
                  // The + sits at the table's right edge, so keep the menu inside the viewport
                  setMenuPosition({
                    top: rect.bottom,
                    left: Math.max(
                      8,
                      Math.min(rect.left, window.innerWidth - 200),
                    ),
                  });
                  setAddMenuOpen((current) => !current);
                }}
              >
                <IconPlus size={14} />
              </StyledIconButton>
              {addMenuOpen && (
                <div onMouseDown={(event) => event.stopPropagation()}>
                  <OutreachRecordTableHiddenFieldsMenu
                    hiddenColumns={hiddenColumns}
                    top={menuPosition.top}
                    left={menuPosition.left}
                    onShowColumn={(columnId) => {
                      onColumnLayoutChange?.(
                        showColumnInLayout(columns, columnLayout, columnId),
                      );
                      setAddMenuOpen(false);
                    }}
                  />
                </div>
              )}
            </StyledAddHeaderCell>
            <StyledFillerHeaderCell />
          </tr>
        </thead>
        <tbody>
          {topSpacerHeight > 0 && (
            <tr aria-hidden style={{ height: topSpacerHeight }}>
              <td colSpan={columnSpan} style={{ padding: 0, border: 0 }} />
            </tr>
          )}
          {windowedRows.map((row) => {
            const rowId = getRowId(row);
            const isSelected = selectedRowIdSet.has(rowId);

            return (
              <StyledRow
                key={rowId}
                isSelected={isSelected}
                isActive={rowId === activeRowId}
                onClick={() => onRowClick?.(row)}
              >
                <StyledCell
                  data-checkbox="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    handleToggleRow(rowId);
                  }}
                >
                  <StyledCheckboxContainer>
                    <Checkbox
                      checked={isSelected}
                      variant={CheckboxVariant.Secondary}
                      aria-label="Select row"
                    />
                  </StyledCheckboxContainer>
                </StyledCell>
                {visibleColumns.map((column, columnIndex) => {
                  const isEditing =
                    editingCell?.rowId === rowId &&
                    editingCell.columnId === column.id;
                  const commitEdit = () => {
                    const pendingEdit = editingCell;

                    setEditingCell(null);

                    if (
                      !column.edit ||
                      !pendingEdit ||
                      pendingEdit.draft === column.edit.getValue(row)
                    ) {
                      return;
                    }

                    void column.edit.onSave(row, pendingEdit.draft);
                  };

                  return (
                    <StyledCell
                      key={column.id}
                      data-sticky={columnIndex === 0 ? 'true' : undefined}
                      onClick={
                        column.edit
                          ? (event) => {
                              event.stopPropagation();
                              setEditingCell({
                                rowId,
                                columnId: column.id,
                                draft: column.edit?.getValue(row) ?? '',
                              });
                            }
                          : undefined
                      }
                    >
                      {isEditing ? (
                        <StyledCellInput
                          autoFocus
                          aria-label={`Edit ${column.label}`}
                          value={editingCell.draft}
                          onClick={(event) => event.stopPropagation()}
                          onChange={(event) =>
                            setEditingCell({
                              rowId,
                              columnId: column.id,
                              draft: event.target.value,
                            })
                          }
                          onBlur={commitEdit}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              commitEdit();
                            } else if (event.key === 'Escape') {
                              setEditingCell(null);
                            }
                          }}
                        />
                      ) : (
                        column.render(row)
                      )}
                    </StyledCell>
                  );
                })}
                <StyledFillerCell />
              </StyledRow>
            );
          })}
          {bottomSpacerHeight > 0 && (
            <tr aria-hidden style={{ height: bottomSpacerHeight }}>
              <td colSpan={columnSpan} style={{ padding: 0, border: 0 }} />
            </tr>
          )}
        </tbody>
      </StyledTable>
      {isDefined(openMenuColumn) && (
        <OutreachRecordTableColumnMenu
          key={openMenuColumn.id}
          columnId={openMenuColumn.id}
          columnLabel={openMenuColumn.label}
          cellTexts={openMenuCellTexts}
          valueType={openMenuColumn.valueType}
          filter={columnFilters.find(
            (filter) => filter.columnId === openMenuColumn.id,
          )}
          sortLevels={sortLevels}
          canHide={openMenuColumn.id !== 'name'}
          top={menuPosition.top}
          left={menuPosition.left}
          onSort={(direction, options) =>
            setSortLevels((previous) =>
              applyOutreachSortLevel(
                previous,
                { columnId: openMenuColumn.id, direction },
                options,
              ),
            )
          }
          onClearSort={() =>
            setSortLevels((previous) =>
              previous.filter((level) => level.columnId !== openMenuColumn.id),
            )
          }
          onHide={() => {
            onColumnLayoutChange?.(
              hideColumnInLayout(columns, columnLayout, openMenuColumn.id),
            );
            setOpenMenuColumnId(null);
          }}
          onFilterChange={(nextFilter) => {
            const otherFilters = columnFilters.filter(
              (filter) => filter.columnId !== openMenuColumn.id,
            );

            onColumnFiltersChange?.(
              nextFilter ? [...otherFilters, nextFilter] : otherFilters,
            );
          }}
          onClose={() => setOpenMenuColumnId(null)}
        />
      )}
    </StyledScrollContainer>
  );
};
