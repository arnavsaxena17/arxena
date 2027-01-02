import {
  type CandidateConversationStatus,
  type CandidateInterviewSlot,
  type CandidateStatusSource,
  type CandidateWakeUpKind,
  type ScreeningPlan,
} from 'twenty-shared/arx';

import { type CandidateJobStatus } from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';
import { type SavedScreeningAnswer } from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';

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
  setConversationStatus(input: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    status: CandidateConversationStatus;
    // Kept as the status note, and as the rejection reason when it closes
    rejectionReason?: string | null;
    // Who set it; the recruiter unless told otherwise
    source?: CandidateStatusSource;
  }): Promise<{ updated: string[]; skipped: string[] }>;
  recordFirstMessage(input: {
    workspaceId: string;
    candidateId: string;
  }): Promise<void>;
  markAwaitingHuman(input: {
    workspaceId: string;
    candidateId: string;
    question: string;
  }): Promise<void>;
  // A deferred instruction the lane owes the candidate, set with set_reminder
  // by the candidate chat itself or by the main agent.
  scheduleWakeUp(input: {
    workspaceId: string;
    candidateId: string;
    kind: CandidateWakeUpKind;
    at: Date;
    note?: string | null;
  }): Promise<void>;
  // Moves a pending follow-up, or closes it when no time is given
  changeWakeUp(input: {
    workspaceId: string;
    candidateId: string;
    reminderId: string;
    at?: Date;
    note?: string | null;
  }): Promise<boolean>;
  // The screening plan for this candidate, or null when the project has none
  getScreeningPlan(input: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{
    plan: ScreeningPlan;
    answeredQuestionIds: string[];
  } | null>;
  // Saves one answer and returns what is still open
  saveScreeningAnswer(input: {
    workspaceId: string;
    candidateId: string;
    question: string;
    answer: string;
  }): Promise<SavedScreeningAnswer | null>;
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
  // The turn waits for the candidate's morning
  markLaneTurnHeld(input: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    sendAfter: string;
  }): Promise<void>;
  // Where this candidate stands, limited to what they may hear. The recruiter is told
  // when an update is owed, and always when inboundText is given (a message on
  // a closed chat, which no agent will read).
  getJobStatus(input: {
    workspaceId: string;
    candidateId: string;
    inboundText?: string;
  }): Promise<CandidateJobStatus | null>;
  // Tells the recruiter that Meta treats a template we send as marketing
  reportMarketingTemplate(input: {
    workspaceId: string;
    candidateId: string;
    templateName: string | null;
    // Meta refused to deliver it
    isBlocked: boolean;
  }): Promise<void>;
  // Tells the agent that WhatsApp rejected a message it had accepted
  reportUndeliveredMessage(input: {
    workspaceId: string;
    candidateId: string;
    messageId: string;
    reason: string;
  }): Promise<void>;
  // Tells the recruiter that a message is held because a value is missing
  reportIncompleteTemplate(input: {
    workspaceId: string;
    candidateId: string;
    reason: string;
  }): Promise<void>;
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
