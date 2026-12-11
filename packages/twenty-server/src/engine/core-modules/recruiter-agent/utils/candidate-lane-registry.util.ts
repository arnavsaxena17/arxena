import { type CandidateInterviewSlot } from 'twenty-shared/arx';

// What the candidate-lane tool code (built with `new`, outside Nest DI) needs
// from CandidateLaneService. A dependency-free registry, so arx-chat files can
// reach the service without importing it and closing an import cycle.
export type CandidateLaneBridge = {
  bookInterviewSlot(input: {
    workspaceId: string;
    candidateId: string;
    start: string;
  }): Promise<
    | { booked: true; slot: CandidateInterviewSlot }
    | { booked: false; reason: string; freeSlots: CandidateInterviewSlot[] }
  >;
  scheduleInterviewReminders(input: {
    workspaceId: string;
    candidateId: string;
    startDateTime: string;
    timeZone?: string | null;
  }): Promise<void>;
  markAwaitingHuman(input: {
    workspaceId: string;
    candidateId: string;
    question: string;
  }): Promise<void>;
};

let registeredCandidateLane: CandidateLaneBridge | null = null;

export const registerCandidateLane = (
  candidateLane: CandidateLaneBridge | null,
): void => {
  registeredCandidateLane = candidateLane;
};

export const getCandidateLane = (): CandidateLaneBridge | null =>
  registeredCandidateLane;
