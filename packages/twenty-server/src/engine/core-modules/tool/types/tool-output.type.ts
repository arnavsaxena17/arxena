import { type RecordReference } from 'src/engine/core-modules/tool/types/record-reference.type';

export type ToolOutput<T = object> = {
  success: boolean;
  message: string;
  error?: string;
  result?: T;
  // The requested action was already performed earlier (e.g. a LinkedIn
  // invitation sent recently). Callers treat this as a benign no-op: the step
  // succeeds, but no new side effects (transcript, pacing, materialize) apply.
  alreadyDone?: boolean;
  warnings?: string[];
  status?: number;
  statusText?: string;
  headers?: Record<string, string>;
  recordReferences?: RecordReference[];
};
