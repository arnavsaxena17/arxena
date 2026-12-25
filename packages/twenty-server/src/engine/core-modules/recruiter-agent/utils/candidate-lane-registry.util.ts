import {
  type CandidateConversationStatus,
  type CandidateInterviewSlot,
  type CandidateWakeUpKind,
  type ScreeningPlan,
  type ScreeningResult,
} from 'twenty-shared/arx';

import { type CandidateJobStatus } from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';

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
  setConversationStatus(input: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    status: CandidateConversationStatus;
  }): Promise<{ updated: string[]; skipped: string[] }>;
  markAwaitingHuman(input: {
    workspaceId: string;
    candidateId: string;
    question: string;
  }): Promise<void>;
  // A deferred instruction the lane owes the candidate. Used by the lane's own
  // wait_then tool and by the master agent's schedule_candidate_action.
  scheduleWakeUp(input: {
    workspaceId: string;
    candidateId: string;
    kind: CandidateWakeUpKind;
    at: Date;
    stage?: string | null;
    note?: string | null;
  }): Promise<void>;
  // The screening plan for this candidate, or null when the project has none
  getScreeningPlan(input: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{
    plan: ScreeningPlan;
    answeredQuestionIds: string[];
  } | null>;
  // Records one scored answer and returns the running total
  recordScreeningAnswer(input: {
    workspaceId: string;
    candidateId: string;
    questionId: string;
    answer: string;
    score: number;
  }): Promise<{
    result: ScreeningResult | null;
    status: CandidateConversationStatus | null;
  }>;
  // Closes the loop on a turn the agent asked for: the lane reports back
  // whether the reply it was asked to write actually went out.
  markLaneTurnSent(input: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
  }): Promise<void>;
  markLaneTurnFailed(input: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    error: string;
  }): Promise<void>;
  // Where this candidate stands, in words they may hear. The recruiter is told
  // when an update is owed, and always when inboundText is given (a message on
  // a closed chat, which no agent will read).
  getJobStatus(input: {
    workspaceId: string;
    candidateId: string;
    inboundText?: string;
  }): Promise<CandidateJobStatus | null>;
  // What the recruiter approved for candidates to be told about the role
  getCandidateGuidance(input: {
    workspaceId: string;
    candidateId: string;
  }): Promise<string | null>;
};

let registeredCandidateLane: CandidateLaneBridge | null = null;

export const registerCandidateLane = (
  candidateLane: CandidateLaneBridge | null,
): void => {
  registeredCandidateLane = candidateLane;
};

export const getCandidateLane = (): CandidateLaneBridge | null =>
  registeredCandidateLane;
