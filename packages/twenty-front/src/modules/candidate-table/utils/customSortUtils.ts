import {
  CANDIDATE_CONVERSATION_STATUS_DEFINITIONS,
  type CandidateConversationStatusGroup,
} from 'twenty-shared/arx';
import { type BaseSortField, type CustomSortState } from '../types/sortTypes';

// Conversations that need the recruiter first, then interviews, then the
// rest of the funnel, furthest along first; closed ones last
const CONVERSATION_STATUS_GROUP_ORDER: Record<
  CandidateConversationStatusGroup,
  number
> = {
  needs_recruiter: 0,
  interview: 1,
  in_progress: 2,
  awaiting_reply: 3,
  not_started: 4,
  closed: 5,
};

const CONVERSATION_STATUS_PRIORITY: Record<string, number> =
  Object.fromEntries(
    // Later in the list is further along; the sort is stable
    [...CANDIDATE_CONVERSATION_STATUS_DEFINITIONS]
      .reverse()
      .sort(
        (left, right) =>
          CONVERSATION_STATUS_GROUP_ORDER[left.group] -
          CONVERSATION_STATUS_GROUP_ORDER[right.group],
      )
      .map((definition, index) => [definition.value, index + 1]),
  );

// Define the priority order for boolean fields (true first, then false)
const BOOLEAN_PRIORITY = {
  true: 1,
  false: 2,
};

export const sortCandidates = (candidates: any[], sortState: CustomSortState, enrichmentFields?: string[]): any[] => {
  if (!candidates.length) return candidates;

  return [...candidates].sort((a, b) => {
    const { field, direction } = sortState;
    
    let comparison = 0;
    
    // Handle base fields
    switch (field as BaseSortField) {
      case 'candConversationStatus':
        comparison = compareConversationStatus(a.candConversationStatus, b.candConversationStatus);
        break;
        
      case 'startChat':
        comparison = compareBoolean(a.startChat, b.startChat);
        break;
        
      case 'startChatCompleted':
        comparison = compareBoolean(a.startChatCompleted, b.startChatCompleted);
        break;
        
      case 'updatedAt':
        comparison = compareDates(a.updatedAt, b.updatedAt);
        break;
        
      default:
        // Handle enrichment fields
        if (enrichmentFields?.includes(field)) {
          comparison = compareEnrichmentField(a[field], b[field]);
        } else {
          return 0;
        }
        break;
    }
    
    // Apply direction (asc/desc)
    return direction === 'desc' ? -comparison : comparison;
  });
};

const compareConversationStatus = (statusA: string | undefined, statusB: string | undefined): number => {
  const priorityA = statusA ? CONVERSATION_STATUS_PRIORITY[statusA] || 999 : 999;
  const priorityB = statusB ? CONVERSATION_STATUS_PRIORITY[statusB] || 999 : 999;
  
  return priorityA - priorityB;
};

const compareBoolean = (valueA: boolean | undefined, valueB: boolean | undefined): number => {
  const priorityA = valueA ? BOOLEAN_PRIORITY.true : BOOLEAN_PRIORITY.false;
  const priorityB = valueB ? BOOLEAN_PRIORITY.true : BOOLEAN_PRIORITY.false;
  
  return priorityA - priorityB;
};

const compareDates = (dateA: string | Date | undefined, dateB: string | Date | undefined): number => {
  if (!dateA && !dateB) return 0;
  if (!dateA) return 1;
  if (!dateB) return -1;
  
  const timeA = new Date(dateA).getTime();
  const timeB = new Date(dateB).getTime();
  
  // Handle invalid dates
  if (isNaN(timeA) && isNaN(timeB)) return 0;
  if (isNaN(timeA)) return 1;
  if (isNaN(timeB)) return -1;
  
  return timeA - timeB;
};

const compareEnrichmentField = (valueA: any, valueB: any): number => {
  // Handle null/undefined values
  if (valueA === null || valueA === undefined) {
    if (valueB === null || valueB === undefined) return 0;
    return 1; // null/undefined values go to end
  }
  if (valueB === null || valueB === undefined) return -1;
  
  // Handle boolean values
  if (typeof valueA === 'boolean' && typeof valueB === 'boolean') {
    return compareBoolean(valueA, valueB);
  }
  
  // Handle numeric values
  if (typeof valueA === 'number' && typeof valueB === 'number') {
    return valueA - valueB;
  }
  
  // Handle string values (case-insensitive)
  if (typeof valueA === 'string' && typeof valueB === 'string') {
    return valueA.toLowerCase().localeCompare(valueB.toLowerCase());
  }
  
  // Fallback to string comparison
  return String(valueA).toLowerCase().localeCompare(String(valueB).toLowerCase());
};

// Helper function to get sort description for display
export const getSortDescription = (sortState: CustomSortState, enrichmentFields?: string[]): string => {
  const baseFieldLabels: Record<BaseSortField, string> = {
    candConversationStatus: 'Conversation Status',
    startChat: 'Chat Started',
    startChatCompleted: 'Chat Completed',
    updatedAt: 'Last Updated',
  };
  
  // Check if it's a base field
  if (baseFieldLabels[sortState.field as BaseSortField]) {
    const directionLabel = sortState.direction === 'asc' ? 'Ascending' : 'Descending';
    return `${baseFieldLabels[sortState.field as BaseSortField]} (${directionLabel})`;
  }
  
  // Check if it's an enrichment field
  if (enrichmentFields?.includes(sortState.field)) {
    const directionLabel = sortState.direction === 'asc' ? 'Ascending' : 'Descending';
    const fieldLabel = sortState.field.charAt(0).toUpperCase() + sortState.field.slice(1);
    return `${fieldLabel} (${directionLabel})`;
  }
  
  // Fallback
  const directionLabel = sortState.direction === 'asc' ? 'Ascending' : 'Descending';
  return `${sortState.field} (${directionLabel})`;
};
