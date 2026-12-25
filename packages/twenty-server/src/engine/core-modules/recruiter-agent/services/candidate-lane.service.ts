import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import {
  buildCandidateLaneEventId,
  type CandidateAwaitingHuman,
  type CandidateBookedSlot,
  type CandidateConversationStatus,
  type CandidateFlags,
  type CandidateInterviewRound,
  type CandidateInterviewSlot,
  type CandidateInterviewWith,
  type CandidateLaneEventAttention,
  type CandidateLaneEventKind,
  type CandidateLaneTurn,
  type CandidateStatusSource,
  type CandidateWakeUp,
  type CandidateWakeUpKind,
  getCandidateConversationStatusDefinition,
  isCandidateConversationStatus,
  mergeCandidateFlags,
  type MessagingChannel,
  parseCandidateFlags,
  type ScreeningPlan,
  type ScreeningResult,
} from 'twenty-shared/arx';
import {
  DataSource,
  type EntityManager,
  In,
  type ObjectLiteral,
} from 'typeorm';

import {
  computeStartChatSpreadDelaysMs,
  DEFAULT_START_CHAT_MAX_SPREAD_MINUTES,
  DEFAULT_START_CHAT_SPREAD_MINUTES_PER_MESSAGE,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/start-chat-spread.util';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import {
  capSimulationDelay,
  isChatSimulationEnabled,
} from 'src/engine/core-modules/arx-chat/utils/chat-simulation.util';
import { InjectCacheStorage } from 'src/engine/core-modules/cache-storage/decorators/cache-storage.decorator';
import { CacheStorageService } from 'src/engine/core-modules/cache-storage/services/cache-storage.service';
import { CacheStorageNamespace } from 'src/engine/core-modules/cache-storage/types/cache-storage-namespace.enum';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { CANDIDATE_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
import { CandidateFitmentService } from 'src/engine/core-modules/recruiter-agent/services/candidate-fitment.service';
import { CandidateNewsService } from 'src/engine/core-modules/recruiter-agent/services/candidate-news.service';
import { CandidateScreeningService } from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';
import {
  type CandidateJobStatus,
  CandidateJobStatusService,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { type CandidateWakeJobData } from 'src/engine/core-modules/recruiter-agent/types/recruiter-agent-job-data.type';
import {
  buildCandidateWakeJobId,
  computeDelayMs,
} from 'src/engine/core-modules/recruiter-agent/utils/build-delayed-job-id.util';
import {
  type CandidateLaneBridge,
  getCandidateLane,
  registerCandidateLane,
} from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';
import {
  buildWakeUpPrompt,
  findBookedSlotConflict,
  getStageStartRefusal,
  isSlotOffered,
  validateInterviewSlots,
} from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { computeNightBefore } from 'src/engine/core-modules/recruiter-agent/utils/compute-night-before.util';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The stages a candidate chat can run. The video interview used to be a stage
// of its own; it is now a tool inside startChat, so only two remain. The old
// name is still accepted for projects whose chatFlowOrder has not been folded
// yet, and is treated as startChat.
export const CANDIDATE_CHAT_STAGES = [
  'startChat',
  'startMeetingSchedulingChat',
] as const;

export type CandidateChatStage = (typeof CANDIDATE_CHAT_STAGES)[number];

// Every stage name the lane may be handed, including the retired one
export const CANDIDATE_CHAT_STAGE_ALIASES = [
  ...CANDIDATE_CHAT_STAGES,
  'startVideoInterviewChat',
] as const;

export const normalizeCandidateChatStage = (
  stage: string | null | undefined,
): CandidateChatStage | null => {
  if (!stage) {
    return null;
  }

  if (stage === 'startVideoInterviewChat') {
    return 'startChat';
  }

  return (CANDIDATE_CHAT_STAGES as readonly string[]).includes(stage)
    ? (stage as CandidateChatStage)
    : null;
};

const AWAITING_HUMAN_HOLDING_DELAY_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;
// A candidate who has not answered a message in a day gets one short nudge
const NO_REPLY_NUDGE_DELAY_MS = 24 * 60 * 60 * 1000;
// A screening question left unanswered for a day gets one chase
const SCREENING_CHASE_DELAY_MS = 24 * 60 * 60 * 1000;
// Longer than the lane's own processing window (silence window + model turn),
// so a turn is only called failed once it genuinely never ran.
const LANE_TURN_STALE_AFTER_MS = 30 * 60 * 1000;

// The queue driver only dedupes waiting jobs, and a delayed job is not
// waiting, so the claim is what stops repeated events and recovery runs from
// queueing the same wake twice. It outlives the delay so it still holds when
// the job fires.
const SCHEDULE_CLAIM_BUFFER_MS = 60 * 60 * 1000;

// One wake turn per candidate, kind and time, even if duplicate jobs exist.
const WAKE_CLAIM_TTL_MS = 15 * 60 * 1000;

const scheduledWakeKey = (candidateId: string, kind: string, at: string) =>
  `candidate-wake-scheduled:${candidateId}:${kind}:${new Date(at).getTime()}`;

const ranWakeKey = (candidateId: string, kind: string, at: string) =>
  `candidate-wake-ran:${candidateId}:${kind}:${new Date(at).getTime()}`;

// The stage a candidate is actually running: the last one started and not
// completed. lastEngagementChatControl only moves when a message is written, so
// it is stale right after a stage start.
export const resolveRunningStage = (flags: CandidateFlags): string | null => {
  for (let index = CANDIDATE_CHAT_STAGES.length - 1; index >= 0; index--) {
    const stage = CANDIDATE_CHAT_STAGES[index];

    if (
      flags[stage] === true &&
      flags[`${stage}Completed` as keyof CandidateFlags] !== true
    ) {
      return stage;
    }
  }

  // A project that still runs the retired video stage reports it as startChat
  if (
    flags.startVideoInterviewChat === true &&
    flags.startVideoInterviewChatCompleted !== true
  ) {
    return 'startChat';
  }

  return flags.lastEngagementChatControl ?? null;
};

type CandidateRecord = ObjectLiteral & {
  id: string;
  name?: string | null;
  candConversationStatus?: string | null;
  projectId?: string | null;
  candidateFlags?: unknown;
  deletedAt?: string | Date | null;
};

type ProjectRecord = ObjectLiteral & {
  id: string;
  candidateGuidance?: string | null;
  startChatSpreadMinutesPerMessage?: number | null;
  startChatMaxSpreadMinutes?: number | null;
};

// Everything the main agent and the candidate chat need from each other (D1,
// D2, D6–D9). The candidate lane keeps its own crons, stages and reply model.
//
// The candidate-lane tool code (ToolCallingAgents) is built with `new`, not
// injected, so it reaches this service through the candidate-lane registry.
@Injectable()
export class CandidateLaneService
  implements CandidateLaneBridge, OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(CandidateLaneService.name);

  constructor(
    @InjectMessageQueue(MessageQueue.candidateEngagementQueue)
    private readonly messageQueueService: MessageQueueService,
    private readonly globalWorkspaceOrmManager: GlobalWorkspaceOrmManager,
    private readonly recruiterApiTokenService: RecruiterApiTokenService,
    private readonly candidateScreeningService: CandidateScreeningService,
    private readonly candidateFitmentService: CandidateFitmentService,
    private readonly candidateNewsService: CandidateNewsService,
    private readonly updateChat: UpdateChat,
    @InjectDataSource()
    private readonly dataSource: DataSource,
    @InjectCacheStorage(CacheStorageNamespace.EngineRecruiterAgent)
    private readonly cache: CacheStorageService,
    private readonly candidateJobStatusService: CandidateJobStatusService,
  ) {}

  onModuleInit(): void {
    registerCandidateLane(this);
  }

  onModuleDestroy(): void {
    if (getCandidateLane() === this) {
      registerCandidateLane(null);
    }
  }

  // D1
  async startStage({
    workspaceId,
    userId,
    projectId,
    candidateIds,
    stage,
    interviewSlots,
    interviewWith,
  }: {
    workspaceId: string;
    userId?: string | null;
    projectId: string;
    candidateIds: string[];
    stage: CandidateChatStage | 'startVideoInterviewChat';
    interviewSlots?: CandidateInterviewSlot[];
    interviewWith?: CandidateInterviewWith;
  }): Promise<{ started: string[]; skipped: string[]; rejected: string[] }> {
    // The retired video stage is startChat now: the link is a tool there
    const normalizedStage = normalizeCandidateChatStage(stage) ?? 'startChat';

    // Scheduling without slots used to write no round, and bookInterviewSlot
    // then accepted any time the candidate named. A scheduling stage is only
    // startable with a valid set of slots, and that is checked before anything
    // is written.
    if (normalizedStage === 'startMeetingSchedulingChat') {
      const slotProblem = validateInterviewSlots(interviewSlots ?? []);

      if (slotProblem) {
        throw new Error(slotProblem);
      }
    }

    const apiToken = await this.recruiterApiTokenService.getToken({
      workspaceId,
      userId,
    });

    if (!apiToken) {
      throw new Error('No API token available for this workspace');
    }

    const { candidates, project } = await this.loadProjectCandidates(
      workspaceId,
      projectId,
      candidateIds,
    );
    const candidateIdsInProject = new Set(candidates.map((item) => item.id));
    const skipped = candidateIds.filter((id) => !candidateIdsInProject.has(id));
    const started: string[] = [];
    const rejected: string[] = [];

    // A stopped chat or a closed conversation is not a stage to start. Queueing
    // it would either be dropped later (wasting a slot) or, worse, message
    // someone who opted out, so it is refused here with a reason.
    const startable = candidates.filter((candidate) => {
      if (getStageStartRefusal(candidate) !== null) {
        rejected.push(candidate.id);

        return false;
      }

      return true;
    });

    if (normalizedStage === 'startMeetingSchedulingChat') {
      const roundId = randomUUID();

      for (const candidate of startable) {
        // A new round replaces the old one, so a slot booked in the previous
        // round must not keep blocking it for everyone else.
        await this.updateFlags(
          workspaceId,
          candidate,
          {
            interviewRound: {
              roundId,
              slots: interviewSlots ?? [],
              ...(interviewWith && { interviewWith }),
            },
            bookedSlot: null,
          },
          'INTERVIEW_SLOTS_SHARED',
        );
      }
    }

    // Same spread as start-chats-queue-by-candidate-ids, so WhatsApp numbers
    // are not burst
    const delays =
      normalizedStage === 'startChat'
        ? computeStartChatSpreadDelaysMs({
            candidateCount: startable.length,
            minutesPerMessage:
              project?.startChatSpreadMinutesPerMessage ??
              DEFAULT_START_CHAT_SPREAD_MINUTES_PER_MESSAGE,
            maxSpreadMinutes:
              project?.startChatMaxSpreadMinutes ??
              DEFAULT_START_CHAT_MAX_SPREAD_MINUTES,
          })
        : [];

    for (const [index, candidate] of startable.entries()) {
      const turnId = randomUUID();

      try {
        await this.updateChat.createInterimChatQueue(
          normalizedStage,
          candidate.id,
          apiToken,
          {
            delayMs: capSimulationDelay(delays[index] ?? 0),
            chatControlType: normalizedStage,
            laneTurnId: turnId,
          },
        );
        await this.recordLaneTurn({
          workspaceId,
          candidate,
          turn: {
            turnId,
            stage: normalizedStage,
            reason: 'stage_start',
            requestedAt: new Date().toISOString(),
            state: 'queued',
            updatedAt: new Date().toISOString(),
          },
        });
        started.push(candidate.id);
        await this.emitLaneEvent({
          workspaceId,
          candidate,
          kind: 'stage_started',
          attention: 'note',
          stage: normalizedStage,
        });
      } catch (error) {
        this.logger.error(
          `Failed to start ${stage} for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        skipped.push(candidate.id);
        await this.emitLaneEvent({
          workspaceId,
          candidate,
          kind: 'stage_failed',
          attention: 'turn',
          stage: normalizedStage,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return { started, skipped, rejected };
  }

  // D2: same effect as the stop-chat endpoint, for many candidates
  async stopChats({
    workspaceId,
    projectId,
    candidateIds,
  }: {
    workspaceId: string;
    projectId: string;
    candidateIds: string[];
  }): Promise<{ stopped: string[]; skipped: string[] }> {
    const { candidates } = await this.loadProjectCandidates(
      workspaceId,
      projectId,
      candidateIds,
    );
    const stopped: string[] = [];

    for (const candidate of candidates) {
      await this.updateFlags(workspaceId, candidate, {
        stopChat: true,
        wakeUps: [],
      });
      stopped.push(candidate.id);
    }

    const stoppedSet = new Set(stopped);

    return {
      stopped,
      skipped: candidateIds.filter((id) => !stoppedSet.has(id)),
    };
  }

  // D7: one entry in candidateFlags.wakeUps plus one delayed job. The job
  // re-checks the entry, so cancelling is removing the entry.
  async scheduleWakeUp({
    workspaceId,
    candidateId,
    kind,
    at,
    stage,
    note,
  }: {
    workspaceId: string;
    candidateId: string;
    kind: CandidateWakeUpKind;
    at: Date;
    stage?: string | null;
    note?: string | null;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const wakeUp: CandidateWakeUp = {
      kind,
      at: at.toISOString(),
      scheduledAt: new Date().toISOString(),
      stage: stage ?? flags.lastEngagementChatControl ?? null,
      note: note ?? null,
    };

    // One pending wake-up per kind: a newer one replaces it
    await this.updateFlags(workspaceId, candidate, {
      wakeUps: [
        ...(flags.wakeUps ?? []).filter((entry) => entry.kind !== kind),
        wakeUp,
      ],
    });

    const delay = capSimulationDelay(computeDelayMs(wakeUp.at));
    const key = scheduledWakeKey(candidateId, kind, wakeUp.at);
    const claimed = await this.cache.setIfAbsent(
      key,
      true,
      delay + SCHEDULE_CLAIM_BUFFER_MS,
    );

    if (!claimed) {
      return;
    }

    try {
      await this.messageQueueService.add<CandidateWakeJobData>(
        CANDIDATE_WAKE_JOB_NAME,
        {
          workspaceId,
          candidateId,
          kind,
          at: wakeUp.at,
          simulation: isChatSimulationEnabled(),
          phone: getChatSimulationPhone(),
        },
        {
          id: buildCandidateWakeJobId(candidateId, kind, wakeUp.at),
          delay,
        },
      );
    } catch (error) {
      // The claim would otherwise block every retry for the whole delay.
      await this.cache.del(key).catch(() => undefined);

      throw error;
    }
  }

  // Delayed jobs live in Redis. A flush loses every candidate follow-up, and
  // unlike agent tasks nothing re-queued them, so a nudge or an interview
  // reminder could vanish silently. The schedule claim stops duplicates.
  async recoverPendingWakes(workspaceId: string): Promise<number> {
    const schema = getWorkspaceSchemaName(workspaceId);
    const rows: Array<{ id: string; candidateFlags: unknown }> =
      await this.dataSource.query(
        `SELECT id, "candidateFlags" FROM "${schema}"."_candidate"
         WHERE "deletedAt" IS NULL AND "candidateFlags" ? 'wakeUps'`,
      );
    let queued = 0;

    for (const row of rows) {
      const flags = parseCandidateFlags(row.candidateFlags) ?? {};

      if (flags.stopChat === true) {
        continue;
      }

      for (const wakeUp of flags.wakeUps ?? []) {
        if (new Date(wakeUp.at).getTime() <= Date.now()) {
          continue;
        }

        const delay = capSimulationDelay(computeDelayMs(wakeUp.at));
        const key = scheduledWakeKey(row.id, wakeUp.kind, wakeUp.at);
        const claimed = await this.cache.setIfAbsent(
          key,
          true,
          delay + SCHEDULE_CLAIM_BUFFER_MS,
        );

        if (!claimed) {
          continue;
        }

        try {
          await this.messageQueueService.add<CandidateWakeJobData>(
            CANDIDATE_WAKE_JOB_NAME,
            {
              workspaceId,
              candidateId: row.id,
              kind: wakeUp.kind,
              at: wakeUp.at,
              simulation: isChatSimulationEnabled(),
              phone: getChatSimulationPhone(),
            },
            {
              id: buildCandidateWakeJobId(row.id, wakeUp.kind, wakeUp.at),
              delay,
            },
          );
        } catch (error) {
          await this.cache.del(key).catch(() => undefined);

          throw error;
        }

        queued++;
      }
    }
    return queued;
  }

  // Replaces the setTimeout reminders (E2): night before at 20:00 in the
  // interview's zone, and one hour before
  async scheduleInterviewReminders({
    workspaceId,
    candidateId,
    startDateTime,
    timeZone,
  }: {
    workspaceId: string;
    candidateId: string;
    startDateTime: string;
    timeZone?: string | null;
  }): Promise<void> {
    const start = new Date(startDateTime);

    if (Number.isNaN(start.getTime())) {
      return;
    }

    const nightBefore = computeNightBefore(start, timeZone ?? 'UTC');
    const oneHourBefore = new Date(start.getTime() - ONE_HOUR_MS);
    const note = `Interview at ${startDateTime}${timeZone ? ` (${timeZone})` : ''}`;
    // In the lab the interview is minutes away, so a reminder whose real time
    // has already passed still has to fire
    const simulation = isChatSimulationEnabled();

    if (simulation || nightBefore.getTime() > Date.now()) {
      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        kind: 'interview_reminder_night_before',
        at: nightBefore,
        note,
      });
    }

    if (simulation || oneHourBefore.getTime() > Date.now()) {
      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        kind: 'interview_reminder_1h',
        at: oneHourBefore,
        note,
      });
    }
  }

  async handleWake(data: CandidateWakeJobData): Promise<void> {
    const candidate = await this.findCandidate(
      data.workspaceId,
      data.candidateId,
    );

    if (!candidate || candidate.deletedAt) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const wakeUp = (flags.wakeUps ?? []).find(
      (entry) => entry.kind === data.kind && entry.at === data.at,
    );

    if (!wakeUp) {
      // Cancelled or replaced since the job was queued
      return;
    }

    const claimed = await this.cache.setIfAbsent(
      ranWakeKey(data.candidateId, data.kind, data.at),
      true,
      WAKE_CLAIM_TTL_MS,
    );

    if (!claimed) {
      // A duplicate job for the same wake-up already ran
      return;
    }

    const remainingWakeUps = (flags.wakeUps ?? []).filter(
      (entry) => entry !== wakeUp,
    );

    await this.updateFlags(data.workspaceId, candidate, {
      wakeUps: remainingWakeUps,
    });

    const skipReason = await this.findWakeSkipReason({
      workspaceId: data.workspaceId,
      candidateId: candidate.id,
      flags,
      wakeUp,
    });

    if (skipReason) {
      this.logger.log(
        `Skipped ${wakeUp.kind} for candidate ${candidate.id}: ${skipReason}`,
      );

      return;
    }

    const apiToken = await this.recruiterApiTokenService.getToken({
      workspaceId: data.workspaceId,
    });

    if (!apiToken) {
      return;
    }

    // The candidate lane runs its own model; this never starts a main-agent
    // turn
    await this.updateChat.createInterimChatQueue(
      buildWakeUpPrompt(wakeUp, flags.awaitingHuman ?? null),
      candidate.id,
      apiToken,
      { chatControlType: flags.lastEngagementChatControl ?? 'startChat' },
    );
  }

  // D8: called by the candidate lane's escalate_to_recruiter tool
  async markAwaitingHuman({
    workspaceId,
    candidateId,
    question,
  }: {
    workspaceId: string;
    candidateId: string;
    question: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const awaitingHuman: CandidateAwaitingHuman = {
      state: 'awaiting_human',
      question,
      askedAt: new Date().toISOString(),
      previousConversationStatus: candidate.candConversationStatus ?? null,
    };

    // The candidate listener (D4) sees the status change and wakes the main
    // agent
    await this.updateFlags(
      workspaceId,
      candidate,
      { awaitingHuman },
      'CANDIDATE_HAS_QUESTION_FOR_RECRUITER',
    );

    await this.scheduleWakeUp({
      workspaceId,
      candidateId,
      kind: 'awaiting_human_holding',
      at: new Date(Date.now() + AWAITING_HUMAN_HOLDING_DELAY_MS),
      note: question,
    });
  }

  // Everything the agent needs to know about where a candidate's chat stands,
  // in one read: the status and who set it, the open question, the booking,
  // the pending follow-ups, and the turns it asked for. Without this the agent
  // had to infer the lane's state from the transcript.
  async getLaneState({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{
    candidateId: string;
    name: string | null;
    projectId: string | null;
    status: CandidateConversationStatus | null;
    statusSource: CandidateStatusSource | null;
    statusSetAt: string | null;
    stopChat: boolean;
    stage: string | null;
    awaitingHuman: CandidateAwaitingHuman | null;
    bookedSlot: CandidateBookedSlot | null;
    interviewRound: CandidateInterviewRound | null;
    wakeUps: CandidateWakeUp[];
    laneTurns: CandidateLaneTurn[];
    screening: {
      hasPlan: boolean;
      answered: number;
      total: number;
      outcome: string | null;
    } | null;
  } | null> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return null;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const screening = await this.candidateScreeningService.getState({
      workspaceId,
      candidateId,
    });

    return {
      candidateId: candidate.id,
      name: candidate.name ?? null,
      projectId: candidate.projectId ?? null,
      status: isCandidateConversationStatus(candidate.candConversationStatus)
        ? candidate.candConversationStatus
        : null,
      statusSource: flags.statusSource ?? null,
      statusSetAt: flags.statusSetAt ?? null,
      stopChat: flags.stopChat === true,
      // lastEngagementChatControl is written by the message path, so it lags a
      // stage the agent just started. The flags are the truth.
      stage: resolveRunningStage(flags),
      awaitingHuman: flags.awaitingHuman ?? null,
      bookedSlot: flags.bookedSlot ?? null,
      interviewRound: flags.interviewRound ?? null,
      wakeUps: flags.wakeUps ?? [],
      laneTurns: flags.laneTurns ?? [],
      screening: screening.plan
        ? {
            hasPlan: true,
            answered: screening.answers.length,
            total: screening.plan.questions.length,
            outcome: screening.result?.outcome ?? null,
          }
        : null,
    };
  }

  // The screening plan the candidate chat should ask, or null when the project
  // has none (the chat then falls back to project.chatQuestions)
  async getScreeningPlan({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<{
    plan: ScreeningPlan;
    answeredQuestionIds: string[];
  } | null> {
    const state = await this.candidateScreeningService.getState({
      workspaceId,
      candidateId,
    });

    if (!state.plan) {
      return null;
    }

    return {
      plan: state.plan,
      answeredQuestionIds: state.answers.map((answer) => answer.questionId),
    };
  }

  // Called by the candidate lane's record_screening_answer tool
  async recordScreeningAnswer({
    workspaceId,
    candidateId,
    questionId,
    answer,
    score,
  }: {
    workspaceId: string;
    candidateId: string;
    questionId: string;
    answer: string;
    score: number;
  }): Promise<{
    result: ScreeningResult | null;
    status: CandidateConversationStatus | null;
  }> {
    const outcome = await this.candidateScreeningService.recordAnswer({
      workspaceId,
      candidateId,
      questionId,
      answer,
      score,
    });

    // An answer clears the chase for that question; the next unanswered one
    // gets its own when the lane sends it
    await this.clearScreeningChase({ workspaceId, candidateId });

    return outcome;
  }

  // A screening question the candidate has not answered is worth one chase.
  // The kind existed with a prompt and no caller before this.
  async scheduleScreeningChase({
    workspaceId,
    candidateId,
    question,
  }: {
    workspaceId: string;
    candidateId: string;
    question: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    if (flags.stopChat === true) {
      return;
    }

    try {
      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        kind: 'chase_screening_question',
        at: new Date(Date.now() + SCREENING_CHASE_DELAY_MS),
        note: question,
      });
    } catch (error) {
      this.logger.warn(
        `Could not schedule a screening chase for ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async clearScreeningChase({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    if (
      !(flags.wakeUps ?? []).some(
        (entry) => entry.kind === 'chase_screening_question',
      )
    ) {
      return;
    }

    await this.updateFlags(workspaceId, candidate, {
      wakeUps: (flags.wakeUps ?? []).filter(
        (entry) => entry.kind !== 'chase_screening_question',
      ),
    });
  }

  // D9: the main agent never writes to the candidate. It hands the answer to
  // a fresh candidate-lane turn.
  async answerQuestion({
    workspaceId,
    userId,
    candidateId,
    answer,
    appliesToAllCandidates,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    answer: string;
    appliesToAllCandidates: boolean;
  }): Promise<{ question: string | null; turnId: string }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const question = flags.awaitingHuman?.question ?? null;

    if (appliesToAllCandidates && candidate.projectId) {
      await this.appendToCandidateGuidance({
        workspaceId,
        projectId: candidate.projectId,
        line: `Candidate FAQ — Q: ${question ?? '(question)'} A: ${answer}`,
      });
    }

    const previousStatus = flags.awaitingHuman?.previousConversationStatus;

    await this.updateFlags(
      workspaceId,
      candidate,
      {
        awaitingHuman: null,
        wakeUps: (flags.wakeUps ?? []).filter(
          (entry) => entry.kind !== 'awaiting_human_holding',
        ),
      },
      // Back to where the conversation was before the question
      candidate.candConversationStatus ===
        'CANDIDATE_HAS_QUESTION_FOR_RECRUITER' &&
        isCandidateConversationStatus(previousStatus)
        ? previousStatus
        : undefined,
    );

    const turnId = await this.queueLaneTurn({
      workspaceId,
      userId,
      candidate,
      stage: flags.lastEngagementChatControl ?? 'startChat',
      reason: 'answer',
      prompt: `[Arxena] The recruiter answered the candidate's question${question ? ` "${question}"` : ''}: ${answer}. Pass this on to the candidate in your own words and carry on the conversation.`,
    });

    await this.emitLaneEvent({
      workspaceId,
      candidate,
      kind: 'question_answered',
      attention: 'note',
      question,
      answer,
    });

    return { question, turnId };
  }

  // The general relay: anything the recruiter wants said that is not an answer
  // to an open question ("tell him the client moved the interview to Monday").
  // answerQuestion is this with the question bookkeeping on top.
  async sendInstruction({
    workspaceId,
    userId,
    candidateId,
    instruction,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    instruction: string;
  }): Promise<{ turnId: string }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    if (flags.stopChat === true) {
      throw new Error(
        'The chat is stopped. Resume it with resume_candidate_chat first.',
      );
    }

    const turnId = await this.queueLaneTurn({
      workspaceId,
      userId,
      candidate,
      stage: flags.lastEngagementChatControl ?? 'startChat',
      reason: 'request_info',
      prompt: `[Arxena] The recruiter asked you to tell the candidate: ${instruction}. Say it in your own words, briefly, and carry on the conversation.`,
    });

    return { turnId };
  }

  // A stop is final until the recruiter lifts it; this is the lift.
  async resumeChat({
    workspaceId,
    userId,
    candidateId,
    instruction,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    instruction?: string | null;
  }): Promise<{ turnId: string }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    await this.updateFlags(workspaceId, candidate, {
      stopChat: false,
      wakeUps: [],
    });

    const turnId = await this.queueLaneTurn({
      workspaceId,
      userId,
      candidate,
      stage: flags.lastEngagementChatControl ?? 'startChat',
      reason: 'request_info',
      prompt: instruction?.trim()
        ? `[Arxena] The recruiter has restarted this chat. Tell the candidate: ${instruction.trim()}`
        : '[Arxena] The recruiter has restarted this chat. Pick the conversation up where it left off, briefly.',
    });

    return { turnId };
  }

  // Cancels the running stage without stopping the chat: the flags go back to
  // "not started", so the lane stops treating this stage as active.
  async cancelStage({
    workspaceId,
    candidateId,
    reason,
  }: {
    workspaceId: string;
    candidateId: string;
    reason: string;
  }): Promise<{ cancelledStage: string | null }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const stage = flags.lastEngagementChatControl ?? null;

    if (!stage) {
      return { cancelledStage: null };
    }

    await this.updateFlags(workspaceId, candidate, {
      [stage]: false,
      wakeUps: (flags.wakeUps ?? []).filter((entry) => entry.stage !== stage),
    });

    this.logger.log(
      `Cancelled stage ${stage} for candidate ${candidateId}: ${reason}`,
    );

    return { cancelledStage: stage };
  }

  // "Wait a day, then send the video link": a durable wake-up with the
  // instruction attached. The lane runs a normal turn when it fires.
  async scheduleAction({
    workspaceId,
    candidateId,
    at,
    directive,
  }: {
    workspaceId: string;
    candidateId: string;
    at: string;
    directive: string;
  }): Promise<{ at: string }> {
    const when = new Date(at);

    if (Number.isNaN(when.getTime())) {
      throw new Error(`"${at}" is not a valid ISO date`);
    }

    if (when.getTime() <= Date.now()) {
      throw new Error('The action time is in the past');
    }

    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    if (flags.stopChat === true) {
      throw new Error(
        'The chat is stopped. Resume it with resume_candidate_chat first.',
      );
    }

    await this.scheduleWakeUp({
      workspaceId,
      candidateId,
      kind: 'scheduled_action',
      at: when,
      note: directive,
    });

    return { at: when.toISOString() };
  }

  // The lane knows some facts directly (a stage it queued, an answer it
  // relayed) that the flag-diff classifier cannot see. They go through the same
  // publisher, so the thread line and the dedupe are shared.
  private async emitLaneEvent({
    workspaceId,
    candidate,
    kind,
    attention,
    stage,
    reason,
    question,
    answer,
    at,
  }: {
    workspaceId: string;
    candidate: CandidateRecord;
    kind: CandidateLaneEventKind;
    attention: CandidateLaneEventAttention;
    stage?: string | null;
    reason?: string | null;
    question?: string | null;
    answer?: string | null;
    at?: string | null;
  }): Promise<void> {
    if (!candidate.projectId) {
      return;
    }

    const eventAt = at ?? new Date().toISOString();

    try {
      await this.candidateNewsService.publishEvents({
        workspaceId,
        projectId: candidate.projectId,
        events: [
          {
            v: 1,
            eventId: buildCandidateLaneEventId({
              candidateId: candidate.id,
              kind,
              discriminator: `${stage ?? ''}:${eventAt}`,
            }),
            candidateId: candidate.id,
            projectId: candidate.projectId,
            candidateName: candidate.name ?? null,
            kind,
            attention,
            at: eventAt,
            ...(stage ? { stage } : {}),
            ...(reason ? { reason } : {}),
            ...(question ? { question } : {}),
            ...(answer ? { answer } : {}),
          },
        ],
      });
    } catch (error) {
      this.logger.warn(
        `Could not publish ${kind} for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // One place that queues a lane turn and records it, so every relay reports
  // back the same way
  private async queueLaneTurn({
    workspaceId,
    userId,
    candidate,
    stage,
    reason,
    prompt,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidate: CandidateRecord;
    stage: string;
    reason: CandidateLaneTurn['reason'];
    prompt: string;
  }): Promise<string> {
    const apiToken = await this.recruiterApiTokenService.getToken({
      workspaceId,
      userId,
    });

    if (!apiToken) {
      throw new Error('No API token available for this workspace');
    }

    const turnId = randomUUID();

    await this.updateChat.createInterimChatQueue(
      prompt,
      candidate.id,
      apiToken,
      {
        chatControlType: stage,
        laneTurnId: turnId,
      },
    );

    await this.recordLaneTurn({
      workspaceId,
      candidate,
      turn: {
        turnId,
        stage,
        reason,
        requestedAt: new Date().toISOString(),
        state: 'queued',
        updatedAt: new Date().toISOString(),
      },
    });

    return turnId;
  }

  // D6: books a slot only if it was offered and no other candidate in the
  // project holds it. The advisory lock serialises bookings per project.
  async bookInterviewSlot({
    workspaceId,
    candidateId,
    start,
  }: {
    workspaceId: string;
    candidateId: string;
    start: string;
  }): Promise<
    | { booked: true; slot: CandidateInterviewSlot }
    | { booked: false; reason: string; freeSlots: CandidateInterviewSlot[] }
  > {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate?.projectId) {
      return { booked: false, reason: 'Candidate not found', freeSlots: [] };
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const round = flags.interviewRound;

    if (!round || round.slots.length === 0) {
      // No round was set up for this candidate. Booking anyway wrote a slot
      // with end === start and a UTC zone, which the calendar then showed as a
      // zero-length meeting; refuse and let the lane ask for times instead.
      return {
        booked: false,
        reason:
          'No interview slots have been offered to this candidate yet, so no time can be confirmed.',
        freeSlots: [],
      };
    }

    const schema = getWorkspaceSchemaName(workspaceId);
    const projectId = candidate.projectId;

    return this.dataSource.transaction(async (manager) => {
      await manager.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
        `interview-slots-${projectId}`,
      ]);

      const rows: Array<{ id: string; candidateFlags: unknown }> =
        await manager.query(
          `SELECT id, "candidateFlags" FROM "${schema}"."_candidate"
           WHERE "projectId" = $1 AND "deletedAt" IS NULL AND id <> $2
             AND "candidateFlags" ? 'bookedSlot'`,
          [projectId, candidateId],
        );
      const takenSlots = rows
        .map((row) => parseCandidateFlags(row.candidateFlags)?.bookedSlot)
        .filter((slot): slot is NonNullable<typeof slot> => !!slot);

      const offered = isSlotOffered(round.slots, start);
      const conflict = findBookedSlotConflict(takenSlots, start);
      const freeSlots = round.slots.filter(
        (slot) => !findBookedSlotConflict(takenSlots, slot.start),
      );

      if (!offered) {
        return {
          booked: false as const,
          reason: 'That time was not one of the offered slots',
          freeSlots,
        };
      }

      if (conflict) {
        return {
          booked: false as const,
          reason: 'Another candidate already took that slot',
          freeSlots,
        };
      }

      // Written on the transaction's own connection, still under the lock, so
      // the next booker sees it committed. Going through the ORM here would
      // open a second connection and the lock would not cover the write.
      await this.updateFlagsInTransaction({
        manager,
        schema,
        candidate,
        patch: {
          bookedSlot: {
            ...offered,
            roundId: round.roundId,
            ...(round.interviewWith && { interviewWith: round.interviewWith }),
            bookedAt: new Date().toISOString(),
          },
        },
        conversationStatus: 'INTERVIEW_SCHEDULED',
      });

      return { booked: true as const, slot: offered };
    });
  }

  private async updateFlagsInTransaction({
    manager,
    schema,
    candidate,
    patch,
    conversationStatus,
  }: {
    manager: EntityManager;
    schema: string;
    candidate: CandidateRecord;
    patch: Partial<CandidateFlags>;
    conversationStatus?: CandidateConversationStatus;
  }): Promise<void> {
    const rows: Array<{ candidateFlags: unknown }> = await manager.query(
      `SELECT "candidateFlags" FROM "${schema}"."_candidate" WHERE id = $1 FOR UPDATE`,
      [candidate.id],
    );
    const merged = mergeCandidateFlags(
      parseCandidateFlags(rows[0]?.candidateFlags ?? candidate.candidateFlags),
      patch,
    );

    await manager.query(
      `UPDATE "${schema}"."_candidate"
       SET "candidateFlags" = $2::jsonb,
           "candConversationStatus" = COALESCE($3, "candConversationStatus"),
           "updatedAt" = now()
       WHERE id = $1`,
      [candidate.id, JSON.stringify(merged), conversationStatus ?? null],
    );

    candidate.candidateFlags = merged;

    if (conversationStatus) {
      candidate.candConversationStatus = conversationStatus;
    }
  }

  // The agent gets a turn id back at once and can ask what became of it. The
  // list is bounded: only the last few turns are worth remembering.
  private async recordLaneTurn({
    workspaceId,
    candidate,
    turn,
  }: {
    workspaceId: string;
    candidate: CandidateRecord;
    turn: CandidateLaneTurn;
  }): Promise<void> {
    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const laneTurns = [...(flags.laneTurns ?? []), turn].slice(-5);

    await this.updateFlags(workspaceId, candidate, { laneTurns });
  }

  // What became of a turn the agent asked for. A turn that is still queued
  // after the lane's own processing window has passed is reported as failed,
  // so the agent does not wait on a job that was dropped.
  async getLaneTurnStatus({
    workspaceId,
    candidateId,
    turnId,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
  }): Promise<CandidateLaneTurn | null> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return null;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const turn =
      (flags.laneTurns ?? []).find((entry) => entry.turnId === turnId) ?? null;

    if (!turn || turn.state !== 'queued') {
      return turn;
    }

    const queuedForMs = Date.now() - new Date(turn.requestedAt).getTime();

    if (queuedForMs < LANE_TURN_STALE_AFTER_MS) {
      return turn;
    }

    return {
      ...turn,
      state: 'failed',
      error: 'The candidate chat never picked this turn up.',
      updatedAt: new Date().toISOString(),
    };
  }

  // Called by the lane once it has written a reply, so the turn the agent is
  // waiting on stops being "queued"
  async markLaneTurnSent({
    workspaceId,
    candidateId,
    turnId,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
  }): Promise<void> {
    await this.updateLaneTurnState({
      workspaceId,
      candidateId,
      turnId,
      state: 'sent',
    });

    // A message that went out and has not been answered is what a nudge is
    // for. The wake-up re-checks for a reply when it fires, so a candidate who
    // answers in the meantime cancels it.
    await this.scheduleNoReplyNudge({ workspaceId, candidateId });
    await this.scheduleNextScreeningChase({ workspaceId, candidateId });
  }

  // The lane just asked a screening question; if the candidate goes quiet, one
  // chase is owed. Only the next unanswered question is chased.
  private async scheduleNextScreeningChase({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<void> {
    try {
      const state = await this.candidateScreeningService.getState({
        workspaceId,
        candidateId,
      });

      if (!state.plan) {
        return;
      }

      const answered = new Set(
        state.answers.map((answer) => answer.questionId),
      );
      const nextQuestion = state.plan.questions.find(
        (question) => !answered.has(question.id),
      );

      if (!nextQuestion) {
        return;
      }

      await this.scheduleScreeningChase({
        workspaceId,
        candidateId,
        question: nextQuestion.text,
      });
    } catch (error) {
      this.logger.warn(
        `Could not schedule a screening chase for ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // The lane sends a message and the candidate goes quiet: one short nudge
  // after a day. Nothing scheduled this before, so the kind existed with a
  // prompt and no caller.
  private async scheduleNoReplyNudge({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

    if (flags.stopChat === true || flags.awaitingHuman) {
      return;
    }

    // One nudge per conversation, not one per message
    if (
      (flags.wakeUps ?? []).some((entry) => entry.kind === 'nudge_no_reply')
    ) {
      return;
    }

    try {
      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        kind: 'nudge_no_reply',
        at: new Date(Date.now() + NO_REPLY_NUDGE_DELAY_MS),
      });
    } catch (error) {
      this.logger.warn(
        `Could not schedule a no-reply nudge for ${candidateId}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async markLaneTurnFailed({
    workspaceId,
    candidateId,
    turnId,
    error,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    error: string;
  }): Promise<void> {
    await this.updateLaneTurnState({
      workspaceId,
      candidateId,
      turnId,
      state: 'failed',
      error,
    });
  }

  private async updateLaneTurnState({
    workspaceId,
    candidateId,
    turnId,
    state,
    error,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    state: CandidateLaneTurn['state'];
    error?: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const laneTurns = (flags.laneTurns ?? []).map((turn) =>
      turn.turnId === turnId
        ? {
            ...turn,
            state,
            updatedAt: new Date().toISOString(),
            ...(error ? { error } : {}),
          }
        : turn,
    );

    await this.updateFlags(workspaceId, candidate, { laneTurns });
  }

  private async findWakeSkipReason({
    workspaceId,
    candidateId,
    flags,
    wakeUp,
  }: {
    workspaceId: string;
    candidateId: string;
    flags: CandidateFlags;
    wakeUp: CandidateWakeUp;
  }): Promise<string | null> {
    if (flags.stopChat === true) {
      return 'chat stopped';
    }

    if (
      wakeUp.stage &&
      flags.lastEngagementChatControl &&
      wakeUp.stage !== flags.lastEngagementChatControl
    ) {
      return `stage moved from ${wakeUp.stage} to ${flags.lastEngagementChatControl}`;
    }

    if (wakeUp.kind === 'awaiting_human_holding') {
      return flags.awaitingHuman ? null : 'question already answered';
    }

    if (
      wakeUp.kind === 'nudge_no_reply' ||
      wakeUp.kind === 'chase_screening_question'
    ) {
      const replied = await this.hasCandidateRepliedSince(
        workspaceId,
        candidateId,
        wakeUp.scheduledAt,
      );

      return replied ? 'candidate replied' : null;
    }

    return null;
  }

  private async hasCandidateRepliedSince(
    workspaceId: string,
    candidateId: string,
    since: string,
  ): Promise<boolean> {
    // Interim prompts are stored as candidate messages too; ours start with
    // [Arxena] and the built-in ones are single keywords
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT id FROM "${getWorkspaceSchemaName(workspaceId)}"."_chatMessage"
       WHERE "candidateId" = $1 AND "createdAt" > $2 AND "deletedAt" IS NULL
         AND "whatsappDeliveryStatus" = 'receivedFromCandidate'
         AND message NOT LIKE '[Arxena]%' AND message !~ '^[A-Za-z]+$'
       LIMIT 1`,
      [candidateId, since],
    );

    return rows.length > 0;
  }

  async getJobStatus({
    workspaceId,
    candidateId,
    inboundText,
  }: {
    workspaceId: string;
    candidateId: string;
    inboundText?: string;
  }): Promise<CandidateJobStatus | null> {
    const result = await this.candidateJobStatusService.getStatus({
      workspaceId,
      candidateId,
    });

    if (result && (result.needsRecruiterUpdate || inboundText)) {
      const candidate = await this.findCandidate(workspaceId, candidateId);

      if (candidate) {
        await this.emitLaneEvent({
          workspaceId,
          candidate,
          kind: 'question_asked',
          attention: 'turn',
          question: inboundText
            ? `Wrote on a closed chat: "${inboundText}"`
            : 'Asked for an update on their application, and was told the recruiter will update them',
        });
      }
    }

    return result?.status ?? null;
  }

  async getCandidateGuidance(input: {
    workspaceId: string;
    candidateId: string;
  }): Promise<string | null> {
    return this.candidateJobStatusService.getGuidance(input);
  }

  async setCandidateGuidance({
    workspaceId,
    projectId,
    guidance,
  }: {
    workspaceId: string;
    projectId: string;
    guidance: string;
  }): Promise<boolean> {
    return this.withRepository<ProjectRecord, boolean>(
      workspaceId,
      'project',
      async (repository) => {
        if (!(await repository.findOne({ where: { id: projectId } }))) {
          return false;
        }

        await repository.update(projectId, { candidateGuidance: guidance });

        return true;
      },
    );
  }

  // The recruiter chose to give this answer to every candidate, so it is
  // already approved for them
  private async appendToCandidateGuidance({
    workspaceId,
    projectId,
    line,
  }: {
    workspaceId: string;
    projectId: string;
    line: string;
  }): Promise<void> {
    await this.withRepository<ProjectRecord>(
      workspaceId,
      'project',
      async (repository) => {
        const project = await repository.findOne({ where: { id: projectId } });

        if (!project) {
          return;
        }

        const dated = `${new Date().toISOString().slice(0, 10)}: ${line}`;
        const existing = project.candidateGuidance?.trim();

        await repository.update(projectId, {
          candidateGuidance: existing ? `${existing}\n${dated}` : dated,
        });
      },
    );
  }

  private async loadProjectCandidates(
    workspaceId: string,
    projectId: string,
    candidateIds: string[],
  ): Promise<{ candidates: CandidateRecord[]; project: ProjectRecord | null }> {
    const candidates = await this.withRepository<
      CandidateRecord,
      CandidateRecord[]
    >(workspaceId, 'candidate', (repository) =>
      repository.find({
        where: { id: In(candidateIds), projectId },
      }),
    );
    const project = await this.withRepository<
      ProjectRecord,
      ProjectRecord | null
    >(workspaceId, 'project', (repository) =>
      repository.findOne({ where: { id: projectId } }),
    );

    // Keep the order the recruiter gave
    const byId = new Map(candidates.map((item) => [item.id, item]));

    return {
      candidates: candidateIds
        .map((id) => byId.get(id))
        .filter((item): item is CandidateRecord => !!item),
      project,
    };
  }

  private async findCandidate(
    workspaceId: string,
    candidateId: string,
  ): Promise<CandidateRecord | null> {
    return this.withRepository<CandidateRecord, CandidateRecord | null>(
      workspaceId,
      'candidate',
      (repository) => repository.findOne({ where: { id: candidateId } }),
    );
  }

  // Through the ORM so the update emits the candidate events the listeners
  // react to
  private async updateFlags(
    workspaceId: string,
    candidate: CandidateRecord,
    patch: Partial<CandidateFlags>,
    conversationStatus?: CandidateConversationStatus,
    statusSource?: CandidateStatusSource,
    rejectionReason?: string | null,
  ): Promise<void> {
    await this.withRepository<CandidateRecord>(
      workspaceId,
      'candidate',
      async (repository) => {
        const fresh = await repository.findOne({ where: { id: candidate.id } });
        const merged = mergeCandidateFlags(
          parseCandidateFlags(
            fresh?.candidateFlags ?? candidate.candidateFlags,
          ),
          {
            ...patch,
            // Every status write records who made it, so the classifier can
            // tell a recruiter correction from its own last pass
            ...(conversationStatus
              ? {
                  statusSource: statusSource ?? 'system',
                  statusSetAt: new Date().toISOString(),
                }
              : {}),
          },
        );

        await repository.update(candidate.id, {
          candidateFlags: merged,
          ...(conversationStatus
            ? {
                candConversationStatus: conversationStatus,
                rejectionReason: rejectionReason ?? null,
              }
            : {}),
        });
        candidate.candidateFlags = merged;

        if (conversationStatus) {
          candidate.candConversationStatus = conversationStatus;
        }
      },
    );
  }

  // The channel a candidate chat sends on is the candidate's messagingChannel
  // field. The lane reads it on every turn, so switching it here is enough for
  // the next stage to go out on the new channel.
  async setMessagingChannel({
    workspaceId,
    projectId,
    candidateIds,
    channel,
  }: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    channel: MessagingChannel;
  }): Promise<{ updated: string[]; skipped: string[] }> {
    const candidates = await this.withRepository<
      CandidateRecord,
      CandidateRecord[]
    >(workspaceId, 'candidate', (repository) =>
      repository.find({
        where: projectId
          ? { id: In(candidateIds), projectId }
          : { id: In(candidateIds) },
      }),
    );
    const updated: string[] = [];

    for (const candidate of candidates) {
      await this.withRepository<CandidateRecord, void>(
        workspaceId,
        'candidate',
        async (repository) => {
          await repository.update(candidate.id, {
            messagingChannel: channel,
          });
        },
      );
      updated.push(candidate.id);
    }

    const updatedSet = new Set(updated);

    return {
      updated,
      skipped: candidateIds.filter((id) => !updatedSet.has(id)),
    };
  }

  // Sets the status for candidates of a project; the agent's tool and the
  // candidate lane use it for facts the transcript classifier cannot see
  async setConversationStatus({
    workspaceId,
    projectId,
    candidateIds,
    status,
    rejectionReason,
  }: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    status: CandidateConversationStatus;
    rejectionReason?: string | null;
  }): Promise<{ updated: string[]; skipped: string[] }> {
    const candidates = await this.withRepository<
      CandidateRecord,
      CandidateRecord[]
    >(workspaceId, 'candidate', (repository) =>
      repository.find({
        where: projectId
          ? { id: In(candidateIds), projectId }
          : { id: In(candidateIds) },
      }),
    );
    const updated: string[] = [];
    const stopsChat =
      status === 'CANDIDATE_OPTED_OUT' || status === 'WRONG_CONTACT';

    for (const candidate of candidates) {
      await this.updateFlags(
        workspaceId,
        candidate,
        stopsChat ? { stopChat: true, wakeUps: [] } : {},
        status,
        // A status set through this path is the recruiter's correction, and it
        // outranks the classifier until the candidate speaks again
        'recruiter',
        getCandidateConversationStatusDefinition(status)?.isTerminal
          ? rejectionReason
          : null,
      );
      updated.push(candidate.id);
    }

    const updatedSet = new Set(updated);

    return {
      updated,
      skipped: candidateIds.filter((id) => !updatedSet.has(id)),
    };
  }

  private async withRepository<TRecord extends ObjectLiteral, TResult = void>(
    workspaceId: string,
    objectName: string,
    callback: (repository: {
      find: (options: object) => Promise<TRecord[]>;
      findOne: (options: object) => Promise<TRecord | null>;
      update: (id: string, patch: Record<string, unknown>) => Promise<unknown>;
    }) => Promise<TResult>,
  ): Promise<TResult> {
    return this.globalWorkspaceOrmManager.executeInWorkspaceContext(
      async () => {
        const repository =
          await this.globalWorkspaceOrmManager.getRepository<TRecord>(
            workspaceId,
            objectName,
            { shouldBypassPermissionChecks: true },
          );

        return callback(
          repository as unknown as Parameters<typeof callback>[0],
        );
      },
      buildSystemAuthContext(workspaceId),
    );
  }
}
