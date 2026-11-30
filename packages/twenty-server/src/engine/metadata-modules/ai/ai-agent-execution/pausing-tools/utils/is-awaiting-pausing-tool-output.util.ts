import { isPlainObject } from 'twenty-shared/utils';

// A pausing tool's pending output is `{ result: { status: 'pending' } }`
export const isAwaitingPausingToolOutput = (toolOutput: unknown): boolean =>
  isPlainObject(toolOutput) &&
  isPlainObject(toolOutput.result) &&
  toolOutput.result.status === 'pending';
