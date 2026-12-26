import { RightDrawerPages } from '@/ui/layout/right-drawer/types/RightDrawerPages';
import { IconMessage } from 'twenty-ui/icon';
import axios from 'axios';
import { REACT_APP_SERVER_BASE_URL } from '~/config';
import { updateOutreachOperatorControls } from '@/outreach-home/utils/outreachJourneyApi';

export type SetAtomState<T> = (update: T | ((previous: T) => T)) => void;
import {
  type CandidateNode,
  isOutreachConversationStage,
  OUTREACH_CONVERSATION_STAGE_LABELS,
} from 'twenty-shared/arx';
import { mergeOtherFields, toOtherFieldsKey } from 'twenty-shared/utils';
// import { Change } from './states/tableStateAtom';

export const updateUnreadMessagesStatus = async (
  unreadMessageIds: string[],
  tokenPair: any,
) => {
  if (!unreadMessageIds?.length) return;

  try {
    await axios.post(
      `${REACT_APP_SERVER_BASE_URL}/arx-chat/update-whatsapp-delivery-status`,
      { listOfMessagesIds: unreadMessageIds },
      {
        headers: {
          Authorization: `Bearer ${tokenPair?.accessOrWorkspaceAgnosticToken?.token}`,
        },
      },
    );
    console.log('Successfully marked messages as read');
  } catch (error) {
    console.error('Error updating message status:', error);
  }
};

// Helper function to check if an ID is a UUID (permanent ID) vs LinkedIn ID (tempId)
const areSelectedIdListsEqual = (left: string[], right: string[]): boolean =>
  left.length === right.length &&
  left.every((id, index) => id === right[index]);

export const isUUID = (id: string): boolean => {
  // UUID format: 8-4-4-4-12 hexadecimal characters
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return uuidRegex.test(id);
};

// Helper function to normalize LinkedIn URLs for comparison
const normalizeLinkedInUrl = (
  url: string | undefined | null | any,
): string | null => {
  if (!url) return null;

  // Ensure url is a string - handle objects that might have url properties
  let urlString: string | null = null;

  if (typeof url === 'string') {
    urlString = url.trim();
  } else if (url && typeof url === 'object') {
    // If it's an object, try to extract the URL from common properties
    // Check for primaryLinkUrl first, but only if it's a non-empty string
    if (
      typeof url.primaryLinkUrl === 'string' &&
      url.primaryLinkUrl.trim().length > 0
    ) {
      urlString = url.primaryLinkUrl.trim();
    } else if (typeof url.url === 'string' && url.url.trim().length > 0) {
      urlString = url.url.trim();
    } else if (
      typeof url.linkedinUrl === 'string' &&
      url.linkedinUrl.trim().length > 0
    ) {
      urlString = url.linkedinUrl.trim();
    }
    // If none of the above worked, don't try String(url) as it will give [object Object]
  }

  // Validate we have a non-empty string
  if (
    !urlString ||
    typeof urlString !== 'string' ||
    urlString.length === 0 ||
    urlString === 'undefined' ||
    urlString === 'null' ||
    urlString === '[object Object]'
  ) {
    return null;
  }

  try {
    // Remove query parameters and fragments
    const urlObj = new URL(urlString);
    // Normalize to https://www.linkedin.com/in/{profile-id} format
    const pathname = urlObj.pathname;
    if (pathname.includes('/in/')) {
      const profileId = pathname.split('/in/')[1]?.split('/')[0];
      if (profileId) {
        return `https://www.linkedin.com/in/${profileId}`;
      }
    }
    return urlObj.origin + urlObj.pathname;
  } catch {
    // If URL parsing fails, try to extract profile ID manually using regex
    if (typeof urlString === 'string') {
      const match = urlString.match(/linkedin\.com\/in\/([^/?]+)/i);
      if (match && match[1]) {
        return `https://www.linkedin.com/in/${match[1]}`;
      }
    }
    return urlString;
  }
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

export type ChatLookupIds = {
  candidateId?: string;
  personId?: string;
};

export const findSelectedTableRow = (
  selectedId: string | null | undefined,
  rows: Array<Record<string, unknown> | CandidateNode>,
): Record<string, unknown> | undefined => {
  if (!selectedId) {
    return undefined;
  }

  return rows.find((row) => {
    const record = row as Record<string, unknown>;
    const otherFields = asRecord(record.otherFields);

    return (
      record.id === selectedId ||
      record.tempId === selectedId ||
      record.personId === selectedId ||
      record.peopleId === selectedId ||
      record.candidateId === selectedId ||
      otherFields?.candidateId === selectedId
    );
  }) as Record<string, unknown> | undefined;
};

const firstUuid = (...values: unknown[]): string | undefined => {
  for (const value of values) {
    if (typeof value === 'string' && isUUID(value)) {
      return value;
    }
  }

  return undefined;
};

export const resolveChatLookupIds = (
  selectedId: string | null | undefined,
  row?: Record<string, unknown>,
): ChatLookupIds => {
  const otherFields = asRecord(row?.otherFields);

  return {
    candidateId: firstUuid(
      otherFields?.candidateId,
      row?.candidateId,
      selectedId,
    ),
    personId: firstUuid(row?.peopleId, row?.personId, selectedId),
  };
};

// Helper function to get permanent ID for a candidate
// Checks if a LinkedIn candidate (by tempId) has been saved to database and has a permanent UUID
export const getPermanentId = (
  rowData: Record<string, unknown>,
  rawData: CandidateNode[] | Record<string, unknown>[],
): string | undefined => {
  // If rowData has a UUID as an id, return it
  if (rowData?.id && isUUID(String(rowData.id))) {
    return String(rowData.id);
  }

  if (!Array.isArray(rawData) || rawData.length === 0) {
    // Fallback: use id if available (even if it's a LinkedIn ID), otherwise tempId
    const fallbackId =
      typeof rowData?.id === 'string' && rowData?.id.length > 0
        ? rowData.id
        : typeof rowData?.tempId === 'string'
          ? rowData.tempId
          : undefined;
    return fallbackId;
  }

  // First, try to match by personId (most reliable)
  // rowData has personId, rawData has peopleId
  if (typeof rowData?.personId === 'string' && rowData.personId.length > 0) {
    const matchingCandidate = rawData.find((candidate: any) => {
      return candidate?.peopleId === rowData.personId;
    });

    if (matchingCandidate?.id && isUUID(String(matchingCandidate.id))) {
      return String(matchingCandidate.id);
    }
  }

  // Second, try to match by name (fallback)
  if (typeof rowData?.name === 'string' && rowData.name.length > 0) {
    const matchingCandidate = rawData.find((candidate: any) => {
      return candidate?.name === rowData.name;
    });

    if (matchingCandidate?.id && isUUID(String(matchingCandidate.id))) {
      return String(matchingCandidate.id);
    }
  }

  // Third, try to find a matching candidate in rawData by LinkedIn URL or uniqueStringKey
  const tempId: string | null =
    typeof rowData?.tempId === 'string'
      ? rowData.tempId
      : rowData?.id && !isUUID(String(rowData.id))
        ? String(rowData.id)
        : null;

  if (tempId) {
    const rowLinkedInUrl =
      typeof (rowData?.linkedinUrl as any)?.primaryLinkUrl === 'string' &&
      (rowData?.linkedinUrl as any)?.primaryLinkUrl !== ''
        ? (rowData?.linkedinUrl as any)?.primaryLinkUrl
        : typeof rowData?.linkedinUrl === 'string'
          ? rowData?.linkedinUrl
          : typeof rowData?.profileUrl === 'string'
            ? rowData?.profileUrl
            : undefined;

    const normalizedRowUrl = normalizeLinkedInUrl(rowLinkedInUrl);

    const matchingCandidate = rawData.find((candidate: any) => {
      // LinkedIn URL field logic: prefer primaryLinkUrl if a non-empty string
      const candidateLinkedInUrl =
        typeof candidate?.people?.linkedinLink?.primaryLinkUrl === 'string' &&
        candidate?.people?.linkedinLink?.primaryLinkUrl !== ''
          ? candidate.people.linkedinLink.primaryLinkUrl
          : undefined;

      const normalizedCandidateUrl = normalizeLinkedInUrl(candidateLinkedInUrl);

      // Compare normalized URLs if both are valid
      if (
        normalizedCandidateUrl &&
        normalizedRowUrl &&
        typeof normalizedCandidateUrl === 'string' &&
        typeof normalizedRowUrl === 'string' &&
        normalizedCandidateUrl.toLowerCase() === normalizedRowUrl.toLowerCase()
      ) {
        return true;
      }

      // Fallback: compare raw LinkedIn URLs directly if both are non-empty strings
      if (
        candidateLinkedInUrl &&
        rowLinkedInUrl &&
        typeof candidateLinkedInUrl === 'string' &&
        typeof rowLinkedInUrl === 'string' &&
        candidateLinkedInUrl.length > 0 &&
        rowLinkedInUrl.length > 0 &&
        candidateLinkedInUrl.toLowerCase() === rowLinkedInUrl.toLowerCase()
      ) {
        return true;
      }

      // Match by uniqueStringKey if both provided as non-empty strings
      if (
        typeof candidate?.people?.uniqueStringKey === 'string' &&
        typeof rowData?.uniqueStringKey === 'string' &&
        candidate.people.uniqueStringKey.length > 0 &&
        rowData.uniqueStringKey.length > 0 &&
        candidate.people.uniqueStringKey.toLowerCase() ===
          (rowData.uniqueStringKey as string).toLowerCase()
      ) {
        return true;
      }

      return false;
    });

    if (matchingCandidate?.id && isUUID(String(matchingCandidate.id))) {
      return String(matchingCandidate.id);
    }
  }

  // Fallback: use id if available (even if it's a LinkedIn ID), otherwise tempId
  const fallbackId =
    typeof rowData?.id === 'string' && rowData?.id.length > 0
      ? rowData.id
      : typeof rowData?.tempId === 'string'
        ? rowData.tempId
        : undefined;

  return fallbackId;
};

const getColumnDataKey = (
  hot: any,
  visualColumnIndex: number,
): string | undefined => {
  const columns = hot.getSettings()?.columns as
    | Array<{ data?: string }>
    | undefined;
  return columns?.[visualColumnIndex]?.data;
};

/** True when selection is a single cell on the candidate name column (opens chat drawer). */
const isSingleCellNameColumn = (
  hot: any,
  column: number,
  column2: number,
): boolean => {
  if (column !== column2) return false;
  return getColumnDataKey(hot, column) === 'name';
};

export const afterSelectionEnd = (
  tableRef: any,
  column: number,
  row: number,
  row2: number,
  column2: number,
  setTableState: any,
  setSelectedCandidateId: SetAtomState<string | null>,
  setUnreadMessagesCounts: SetAtomState<Record<string, number>>,
  setContextStoreNumberOfSelectedRecords: any,
  setContextStoreTargetedRecordsRule: any,
  openRightDrawer: any,
  tokenPair: any,
  rawData?: any[],
  selectedRowIdsRef?: { current: string[] },
) => {
  console.log('row in afterSelectionEnd', row);
  console.log('row2 in afterSelectionEnd', row2);

  // Header clicks (filter caret / sort) use row === -1. Updating React state
  // here re-renders HotTable, which calls updateSettings and destroys the
  // DropdownMenu plugin mid-open — filters appear broken.
  if (row < 0 || row2 < 0) {
    return;
  }

  const hot = tableRef.current?.hotInstance;
  if (!hot) return;

  try {
    const selectedIds = hot.getSelected();
    console.log('selectedIds in afterSelectionEnd', selectedIds);

    // Checkbox clicks are owned by afterChange/handleCheckboxChange. Updating
    // selectedRowIds here as well toggles on every HotTable updateSettings and
    // loops with afterSelectionEnd. Match by data key — columns can be moved.
    if (getColumnDataKey(hot, column) === 'checkbox') {
      return;
    }

    const selectedRows: string[] = [];
    for (let i = Math.min(row, row2); i <= Math.max(row, row2); i++) {
      const physicalRow = hot.toPhysicalRow(i);
      const rowData = hot.getSourceDataAtRow(physicalRow);
      const candidateId = getPermanentId(rowData, rawData || []);

      if (rowData && candidateId) {
        selectedRows.push(candidateId);
      }
    }

    // updateSettings can fire afterSelectionEnd with an empty range while the
    // instance is being rebuilt. Clearing selection here oscillates with the
    // previous selectedRowIds write and loops React.
    if (selectedRows.length === 0) {
      return;
    }

    const previousSelectedIds = selectedRowIdsRef?.current ?? [];
    if (areSelectedIdListsEqual(previousSelectedIds, selectedRows)) {
      return;
    }

    if (selectedRowIdsRef) {
      selectedRowIdsRef.current = selectedRows;
    }

    // Name-column single cell: open chat only when the selected row set changed.
    // updateSettings re-fires afterSelectionEnd; opening the drawer then
    // (new side-panel pageId) retriggers HotTable → max update depth.
    if (
      selectedIds.length === 1 &&
      row === row2 &&
      isSingleCellNameColumn(hot, column, column2)
    ) {
      const physicalRow = hot.toPhysicalRow(row);
      const selectedRow = hot.getSourceDataAtRow(physicalRow);

      if (selectedRow?.id) {
        const candidateId =
          getPermanentId(selectedRow, rawData || []) || selectedRow.id;
        setSelectedCandidateId(candidateId);
        // Defer so Handsontable updateSettings can finish. Opening the side
        // panel synchronously retriggers afterSelectionEnd and max update depth.
        window.setTimeout(() => {
          if (
            selectedRow?.otherFields &&
            typeof selectedRow.otherFields === 'object' &&
            (selectedRow.otherFields as { openOutreachJourneyTab?: boolean })
              .openOutreachJourneyTab
          ) {
            localStorage.setItem('candidate-chat-default-tab', 'journey');
          }

          openRightDrawer(RightDrawerPages.CandidateChat, {
            title: `Chat with ${selectedRow.fullName || selectedRow.name || 'Candidate'}`,
            Icon: IconMessage,
            meta: {
              candidateId: candidateId,
              unreadMessageIds: [],
            },
          });
        }, 0);
      }
    }

    setTableState((prev: any) => {
      const currentSelectedIds = Array.isArray(prev.selectedRowIds)
        ? prev.selectedRowIds
        : [];

      if (areSelectedIdListsEqual(currentSelectedIds, selectedRows)) {
        return prev;
      }

      return {
        ...prev,
        selectedRowIds: selectedRows,
      };
    });

    setSelectedCandidateId(selectedRows[0] ?? null);

    setContextStoreNumberOfSelectedRecords(selectedRows.length);
    setContextStoreTargetedRecordsRule({
      mode: 'selection',
      selectedRecordIds: selectedRows,
    });
  } catch (error) {
    console.error('Error in afterSelectionEnd:', error);
  }
};

type Change = {
  row: number;
  prop: string;
  oldValue: any;
  newValue: any;
  rowId: string;
};

type PendingUpdate = {
  row: number;
  prop: string;
  oldValue: any;
  newValue: any;
  rowData: any;
  endpoint: string;
  isDirectField: boolean;
};

const handleUndoStackUpdate = (
  changes: any[],
  hot: any,
  setTableState: any,
) => {
  const changesForUndo: Change[] = changes
    .map(([row, prop, oldValue, newValue]: [number, string, any, any]) => {
      const rowData = hot.getSourceDataAtRow(row);
      return {
        row,
        prop,
        oldValue,
        newValue,
        rowId: rowData?.id,
      };
    })
    .filter((change: Change) => change.oldValue !== change.newValue);

  if (changesForUndo.length > 0) {
    setTableState((prev: any) => {
      const currentUndoStack = Array.isArray(prev.undoStack)
        ? prev.undoStack
        : [];
      return {
        ...prev,
        undoStack: [...currentUndoStack, ...changesForUndo],
        redoStack: [], // Clear redo stack on new edit
      };
    });
  }
};

const handleCheckboxChange = (
  rowData: any,
  newValue: boolean,
  setTableState: any,
  setSelectedCandidateId: SetAtomState<string | null>,
  rawData?: any[],
  setContextStoreNumberOfSelectedRecords?: (count: number) => void,
  setContextStoreTargetedRecordsRule?: (rule: {
    mode: 'selection';
    selectedRecordIds: string[];
  }) => void,
) => {
  console.log('prop is checkbox and hence setting table states');
  let nextSelectedIds: string[] = [];
  setTableState((prev: any) => {
    const currentSelectedIds = Array.isArray(prev.selectedRowIds)
      ? prev.selectedRowIds
      : [];
    console.log('currentSelectedIds::', currentSelectedIds);

    const candidateId = getPermanentId(rowData, rawData || []);
    console.log('candidateId selected of rowData::', candidateId);

    if (candidateId === undefined) {
      nextSelectedIds = currentSelectedIds;
      return prev;
    }

    const isSelected = currentSelectedIds.includes(candidateId);

    if (newValue === true && !isSelected) {
      nextSelectedIds = [...currentSelectedIds, candidateId];
      return {
        ...prev,
        selectedRowIds: nextSelectedIds,
      };
    }

    if (newValue === false && isSelected) {
      nextSelectedIds = currentSelectedIds.filter(
        (id: string) => id !== candidateId,
      );
      return {
        ...prev,
        selectedRowIds: nextSelectedIds,
      };
    }

    nextSelectedIds = currentSelectedIds;
    return prev;
  });
  setSelectedCandidateId(nextSelectedIds[0] ?? null);

  // HotTableActionMenu reads the project context store, not tableState.
  // afterSelectionEnd skips checkbox column, so we must update it here.
  setContextStoreNumberOfSelectedRecords?.(nextSelectedIds.length);
  setContextStoreTargetedRecordsRule?.({
    mode: 'selection',
    selectedRecordIds: nextSelectedIds,
  });
};

const resolveOutreachConversationStageValue = (value: unknown): string => {
  if (typeof value !== 'string' || value.length === 0) {
    return 'NONE';
  }

  if (isOutreachConversationStage(value)) {
    return value;
  }

  const match = Object.entries(OUTREACH_CONVERSATION_STAGE_LABELS).find(
    ([, label]) => label === value,
  );

  return match?.[0] ?? value;
};

const DIRECT_TABLE_FIELDS = new Set([
  'id',
  'personId',
  'name',
  'phone',
  'email',
  'remarks',
  'candConversationStatus',
  'checkbox',
  'startChat',
  'startChatCompleted',
  'jobTitle',
  'jobCompanyName',
  'updatedAt',
  'stopChat',
  'startOutreach',
  'stopOutreach',
  'source',
  'messagingChannel',
  'resdexNaukriUrl',
  'hiringNaukriUrl',
  'linkedinUrl',
  'lastMessage',
  'messagesExchanged',
  'outreachConversationStage',
  'hasCv',
]);

const updateTableState = (
  rowData: any,
  prop: string,
  newValue: any,
  setTableState: any,
  hot: any,
) => {
  console.log(`Updating field: ${prop} for row ${rowData.id}`);
  console.log(`Column index for ${prop}:`, hot?.propToCol(prop));

  setTableState((prev: any) => {
    const updatedRawData = [...prev.rawData];
    // Match by id (table row id from ProcessedData) or by peopleId (rawData) === personId (table row)
    const index = updatedRawData.findIndex(
      (item: any) =>
        item.id === rowData.id ||
        (item.peopleId && item.peopleId === rowData.personId),
    );

    if (index >= 0) {
      const currentRow = updatedRawData[index];

      // Special handling for phone: ProcessedData reads phoneNumber.primaryPhoneNumber
      if (prop === 'phone') {
        const currentPhoneValue =
          currentRow.phoneNumber?.primaryPhoneNumber ??
          currentRow.people?.phones?.primaryPhoneNumber;
        if (currentPhoneValue === newValue) {
          return prev;
        }
        const updatedRow = { ...currentRow };
        updatedRow.phoneNumber = {
          ...(updatedRow.phoneNumber || {}),
          primaryPhoneNumber: newValue,
        };
        // The table shows the person's phone
        updatedRow.people = {
          ...updatedRow.people,
          phones: { ...updatedRow.people?.phones, primaryPhoneNumber: newValue },
        };
        updatedRawData[index] = updatedRow;
        return {
          ...prev,
          rawData: updatedRawData,
        };
      }

      // Special handling for email: ProcessedData reads email.primaryEmail
      if (prop === 'email') {
        const currentEmailValue =
          typeof currentRow.email === 'string'
            ? currentRow.email
            : currentRow.email?.primaryEmail;
        if (currentEmailValue === newValue) {
          return prev;
        }
        const updatedRow = { ...currentRow };
        updatedRow.email = {
          ...(typeof currentRow.email === 'object' && currentRow.email !== null
            ? currentRow.email
            : {}),
          primaryEmail: newValue,
        };
        updatedRawData[index] = updatedRow;
        return {
          ...prev,
          rawData: updatedRawData,
        };
      }

      const isDirectField = DIRECT_TABLE_FIELDS.has(prop);

      if (isDirectField) {
        if (currentRow[prop] === newValue) {
          return prev;
        }
        const updatedRow = { ...currentRow };
        updatedRow[prop] = newValue;
        updatedRawData[index] = updatedRow;
      } else {
        const updatedRow = { ...currentRow };
        updatedRow.otherFields = mergeOtherFields(
          updatedRow.otherFields || {},
          {
            [toOtherFieldsKey(prop)]: newValue,
          },
        );
        updatedRawData[index] = updatedRow;
      }
    } else {
      // Row not found in rawData (e.g. id/personId mismatch); avoid spurious re-render
      return prev;
    }

    console.log('updatedRawData in updateTableState::', updatedRawData);
    return {
      ...prev,
      rawData: updatedRawData,
    };
  });

  // IMMEDIATELY update the table's visual state
  if (hot) {
    // Find the current visual row index for this data
    const allData = hot.getSourceData();
    const physicalIndex = allData.findIndex(
      (item: any) => item.id === rowData.id,
    );
    if (physicalIndex >= 0) {
      const visualRow = hot.toVisualRow(physicalIndex);
      const colIndex = hot.propToCol(prop);
      if (
        visualRow !== null &&
        visualRow !== undefined &&
        colIndex !== null &&
        colIndex !== undefined
      ) {
        hot.setDataAtCell(visualRow, colIndex, newValue, 'external');
      }
    }
  }
};

const revertTableState = (
  rowData: any,
  prop: string,
  oldValue: any,
  hot: any,
  setTableState: any,
) => {
  setTableState((prev: any) => {
    const updatedRawData = [...prev.rawData];
    const index = updatedRawData.findIndex((item) => item.id === rowData.id);
    if (index < 0) return prev;
    const currentRow = updatedRawData[index];
    let updatedRow: any;
    if (prop === 'phone') {
      updatedRow = {
        ...currentRow,
        phoneNumber: {
          ...(currentRow.phoneNumber || {}),
          primaryPhoneNumber: oldValue,
        },
        people: {
          ...currentRow.people,
          phones: { ...currentRow.people?.phones, primaryPhoneNumber: oldValue },
        },
      };
    } else if (prop === 'email') {
      updatedRow = {
        ...currentRow,
        email: {
          ...(typeof currentRow.email === 'object' && currentRow.email !== null
            ? currentRow.email
            : {}),
          primaryEmail: oldValue,
        },
      };
    } else {
      updatedRow = { ...currentRow, [prop]: oldValue };
    }
    updatedRawData[index] = updatedRow;
    return { ...prev, rawData: updatedRawData };
  });

  // Then update the UI, accounting for sorting
  if (hot) {
    // Find the current visual row index for this data
    const allData = hot.getSourceData();
    const physicalIndex = allData.findIndex(
      (item: any) => item.id === rowData.id,
    );
    if (physicalIndex >= 0) {
      const visualRow = hot.toVisualRow(physicalIndex);
      if (visualRow !== null && visualRow !== undefined) {
        hot.setDataAtCell(visualRow, hot.propToCol(prop), oldValue, 'external');
      }
    }
  }
};

const processBackendUpdate = async (
  update: PendingUpdate,
  getLatestToken: () => string | undefined,
  setTableState: any,
  tableRef: React.RefObject<any>,
  rawData?: any[],
) => {
  const { prop, oldValue, newValue, rowData, endpoint } = update;
  console.log('rowData in processBackendUpdate::', rowData);
  // Skip backend update if this is a fetched candidate (no personId)
  if (!rowData.personId) {
    console.log(
      `Skipping backend update for fetched candidate ${rowData.id} - no personId`,
    );
    return;
  }

  // Get permanent ID (UUID) - ensure we only send UUIDs, not LinkedIn IDs or tempIds
  const candidateId = getPermanentId(rowData, rawData || []);
  if (!candidateId || !isUUID(candidateId)) {
    console.log(
      `Skipping backend update for candidate ${rowData.id} - no valid UUID found (candidateId: ${candidateId})`,
    );
    return;
  }

  try {
    const latestToken = getLatestToken();
    if (!latestToken) {
      throw new Error('No valid token available');
    }

    if (
      prop === 'outreachConversationStage' &&
      typeof rowData.outreachProjectId === 'string' &&
      rowData.outreachProjectId.length > 0
    ) {
      const enrolledCandidateId =
        typeof rowData.candidateId === 'string' && isUUID(rowData.candidateId)
          ? rowData.candidateId
          : candidateId;

      await updateOutreachOperatorControls({
        projectId: rowData.outreachProjectId,
        candidateId: enrolledCandidateId,
        outreachConversationStage:
          resolveOutreachConversationStageValue(newValue),
        accessToken: latestToken,
      });
      return;
    }

    // Outreach home rows use peopleId as row.id; prefer enrolled candidateId.
    if (prop === 'startOutreach' || prop === 'stopOutreach') {
      const enrolledCandidateId =
        typeof rowData.candidateId === 'string' && isUUID(rowData.candidateId)
          ? rowData.candidateId
          : typeof rowData.isOutreachHomeRow === 'boolean' &&
              rowData.isOutreachHomeRow === true
            ? undefined
            : candidateId;

      if (!enrolledCandidateId || !isUUID(enrolledCandidateId)) {
        revertTableState(
          rowData,
          prop,
          oldValue,
          tableRef.current?.hotInstance,
          setTableState,
        );
        return;
      }

      const projectId =
        typeof rowData.outreachProjectId === 'string' &&
        rowData.outreachProjectId.length > 0
          ? rowData.outreachProjectId
          : undefined;

      // Checkbox renderer may pass boolean or string; coerce before branching.
      const isFlagEnabled = newValue === true || newValue === 'true';

      if (isFlagEnabled) {
        const endpoint =
          prop === 'startOutreach'
            ? `${REACT_APP_SERVER_BASE_URL}/outreach-command/candidates/start-outreach`
            : `${REACT_APP_SERVER_BASE_URL}/outreach-command/candidates/stop-outreach`;

        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${latestToken}`,
          },
          body: JSON.stringify({
            candidateIds: [enrolledCandidateId],
            ...(projectId ? { projectId } : {}),
          }),
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        // Start clears stop; stop clears start — keep sibling cell in sync.
        const siblingProp =
          prop === 'startOutreach' ? 'stopOutreach' : 'startOutreach';
        updateTableState(
          rowData,
          siblingProp,
          false,
          setTableState,
          tableRef.current?.hotInstance,
        );
        return;
      }

      // Clearing a flag writes into candidateFlags via update-candidate-field
      const response = await fetch(
        `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/update-candidate-field`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${latestToken}`,
          },
          body: JSON.stringify({
            candidateId: enrolledCandidateId,
            fieldName: prop,
            value: false,
            personId: rowData.personId,
          }),
        },
      );

      if (!response.ok) {
        throw new Error(await response.text());
      }
      return;
    }

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${latestToken}`,
      },
      body: JSON.stringify({
        candidateId,
        fieldName: prop,
        value: newValue,
        personId: rowData.personId,
      }),
    });

    if (!response.ok) {
      console.error('Update failed:', await response.text());
      revertTableState(
        rowData,
        prop,
        oldValue,
        tableRef.current?.hotInstance,
        setTableState,
      );
    }
  } catch (error) {
    console.error('Update failed:', error);
    revertTableState(
      rowData,
      prop,
      oldValue,
      tableRef.current?.hotInstance,
      setTableState,
    );
  }
};

export const afterChange = async (
  tableRef: React.RefObject<any>,
  changes: any,
  source: any,
  projectId: string,
  getLatestToken: () => string | undefined,
  setTableState: any,
  setSelectedCandidateId: SetAtomState<string | null>,
  refreshData: any,
  rawData?: any[],
  setContextStoreNumberOfSelectedRecords?: (count: number) => void,
  setContextStoreTargetedRecordsRule?: (rule: {
    mode: 'selection';
    selectedRecordIds: string[];
  }) => void,
) => {
  if (!changes) return;

  const hot = tableRef.current?.hotInstance;
  if (!hot) return;

  // Skip processing for internal Handsontable updates that don't represent user edits
  // 'updateData' is triggered when Handsontable updates its internal data structure
  // 'loadData' is triggered when data is loaded into the table
  // 'external' is triggered when we call setDataAtCell(..., 'external') for optimistic update -
  // skipping it avoids double-processing and prevents the table from being overwritten before
  // React re-renders with updated state (rawData -> processedData -> mergedData -> table data)
  if (
    source === 'undo' ||
    source === 'redo' ||
    source === 'updateData' ||
    source === 'loadData' ||
    source === 'external'
  ) {
    // Silently skip - these are internal Handsontable operations, not user edits
    return;
  }

  // Only log when we're actually processing user edits
  console.log('source in afterChange', source);

  // Handle undo stack updates for direct edits
  if (source === 'edit') {
    const changesForUndo: Change[] = changes
      .map(([row, prop, oldValue, newValue]: [number, string, any, any]) => {
        // Convert visual row to physical row for storage
        const physicalRow = hot.toPhysicalRow(row);
        const rowData = hot.getSourceDataAtRow(physicalRow);
        return {
          row: physicalRow, // Store physical row index
          prop,
          oldValue,
          newValue,
          rowId: rowData?.id,
        };
      })
      .filter((change: Change) => change.oldValue !== change.newValue);

    if (changesForUndo.length > 0) {
      setTableState((prev: any) => {
        const currentUndoStack = Array.isArray(prev.undoStack)
          ? prev.undoStack
          : [];
        return {
          ...prev,
          undoStack: [...currentUndoStack, ...changesForUndo],
          redoStack: [], // Clear redo stack on new edit
        };
      });
    }
  }

  // Track updates
  const updatedRows = new Set();
  const pendingUpdates: PendingUpdate[] = [];

  for (const [visualRow, prop, oldValue, newValue] of changes) {
    if (oldValue === newValue) continue;

    console.log('oldValue in afterChange::', oldValue);
    console.log('newValue in afterChange::', newValue);

    // Convert visual row to physical row
    const physicalRow = hot.toPhysicalRow(visualRow);
    const rowData = hot.getSourceDataAtRow(physicalRow);

    console.log('rowData in afterChange::', rowData);
    if (!rowData || !rowData.id) continue;

    // Checkbox renderer/updateSettings writes are not user edits. Treating them
    // as such clears selectedRowIds and retriggers HotTable → max update depth.
    if (prop === 'checkbox') {
      if (source === 'edit') {
        handleCheckboxChange(
          rowData,
          newValue,
          setTableState,
          setSelectedCandidateId,
          rawData,
          setContextStoreNumberOfSelectedRecords,
          setContextStoreTargetedRecordsRule,
        );
      }
      continue;
    }

    const isDirectField = DIRECT_TABLE_FIELDS.has(prop);
    console.log(`Updating field: ${prop}, isDirectField: ${isDirectField}`);

    // Check if this is a saved candidate (has personId) or fetched candidate (no personId)
    const isSavedCandidate = !!rowData.personId;
    console.log(
      `Candidate ${rowData.id} is ${isSavedCandidate ? 'saved' : 'fetched'} (personId: ${rowData.personId})`,
    );

    const nextValue =
      prop === 'outreachConversationStage'
        ? resolveOutreachConversationStageValue(newValue)
        : newValue;

    // Update UI immediately (optimistic update)
    updateTableState(rowData, prop, nextValue, setTableState, hot);

    // Only queue backend updates for saved candidates
    if (isSavedCandidate) {
      const endpoint = isDirectField
        ? `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/update-candidate-field`
        : `${REACT_APP_SERVER_BASE_URL}/candidate-sourcing/update-candidate-field-value`;

      // Queue for background processing
      pendingUpdates.push({
        row: visualRow,
        prop,
        oldValue,
        newValue: nextValue,
        rowData,
        endpoint,
        isDirectField,
      });
    } else {
      console.log(
        `Skipping backend update for fetched candidate ${rowData.id} - changes are local only`,
      );
    }

    updatedRows.add(rowData.id);
  }

  console.log('updatedRows in afterChange::', updatedRows);

  // Process updates in the background
  pendingUpdates.forEach((update) =>
    processBackendUpdate(
      update,
      getLatestToken,
      setTableState,
      tableRef,
      rawData,
    ),
  );
};

export const performUndo = async (
  tableRef: React.RefObject<any>,
  setTableState: any,
) => {
  const hot = tableRef.current?.hotInstance;
  if (!hot) return;

  setTableState((prev: any) => {
    const currentUndoStack = Array.isArray(prev.undoStack)
      ? prev.undoStack
      : [];
    const currentRedoStack = Array.isArray(prev.redoStack)
      ? prev.redoStack
      : [];

    if (currentUndoStack.length === 0) return prev;

    const lastChange = currentUndoStack[currentUndoStack.length - 1];
    const { row, prop, oldValue, rowId } = lastChange;

    // Update the cell with the old value
    hot.setDataAtRowProp(row, prop, oldValue, 'undo');

    return {
      ...prev,
      undoStack: currentUndoStack.slice(0, -1),
      redoStack: [...currentRedoStack, lastChange],
    };
  });
};

export const performRedo = async (
  tableRef: React.RefObject<any>,
  setTableState: any,
) => {
  const hot = tableRef.current?.hotInstance;
  if (!hot) return;

  setTableState((prev: any) => {
    const currentUndoStack = Array.isArray(prev.undoStack)
      ? prev.undoStack
      : [];
    const currentRedoStack = Array.isArray(prev.redoStack)
      ? prev.redoStack
      : [];

    if (currentRedoStack.length === 0) return prev;

    const lastChange = currentRedoStack[currentRedoStack.length - 1];
    const { row, prop, newValue, rowId } = lastChange;

    // Update the cell with the new value
    hot.setDataAtRowProp(row, prop, newValue, 'redo');

    return {
      ...prev,
      redoStack: currentRedoStack.slice(0, -1),
      undoStack: [...currentUndoStack, lastChange],
    };
  });
};
