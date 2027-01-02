import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';

import { randomUUID } from 'crypto';
import {
  type CandidateAwaitingHuman,
  type CandidateBookedSlot,
  type CandidateConversationStatus,
  type CandidateFlags,
  type CandidateInterviewRound,
  type CandidateInterviewSlot,
  type CandidateInterviewWith,
  type CandidateLaneTurn,
  type CandidateStatusSource,
  type CandidateWakeUp,
  type CandidateWakeUpKind,
  getCandidateConversationStatusDefinition,
  getCandidateWakeUpId,
  isCandidateConversationStatus,
  mergeCandidateFlags,
  type MessagingChannel,
  parseCandidateFlags,
  type ScreeningPlan,
} from 'twenty-shared/arx';
import { DataSource, In, type ObjectLiteral } from 'typeorm';
import { type QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity';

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
import {
  CandidateScreeningService,
  type SavedScreeningAnswer,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-screening.service';
import {
  type CandidateJobStatus,
  CandidateJobStatusService,
} from 'src/engine/core-modules/recruiter-agent/services/candidate-job-status.service';
import { LaneNewsService } from 'src/engine/core-modules/recruiter-agent/services/lane-news.service';
import { RecruiterApiTokenService } from 'src/engine/core-modules/recruiter-agent/services/recruiter-api-token.service';
import { type LaneEvent } from 'src/engine/core-modules/recruiter-agent/types/lane-event.type';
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
  getChatStartRefusal,
  isSlotOffered,
  validateInterviewSlots,
} from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { LANE_TURN_CANCELLED } from 'src/engine/core-modules/recruiter-agent/constants/lane-turn-cancelled.constant';
import { getChatSimulationPhone } from 'src/engine/core-modules/whatsapp-agent/whatsapp-simulation-context';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import {
  type LockedRecords,
  withLockedWorkspaceRecords,
} from 'src/engine/core-modules/arx-chat/utils/workspace-repository.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

// The one control the chat worker knows: the chat is on
const CHAT_CONTROL = 'startChat';
// Longer than the lane's own processing window (silence window + model turn),
// so a turn is only called failed once it genuinely never ran.
export const LANE_TURN_STALE_AFTER_MS = 30 * 60 * 1000;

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

const INTERVIEW_REMINDER_KINDS: CandidateWakeUpKind[] = [
  'interview_reminder_night_before',
  'interview_reminder_1h',
];

// The flag that says the chat is on. The two retired stage flags still count
// for candidates who were started before there was one chat.
export const isCandidateChatOn = (flags: CandidateFlags): boolean =>
  flags.startChat === true ||
  flags.startMeetingSchedulingChat === true ||
  flags.startVideoInterviewChat === true;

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
    private readonly laneNewsService: LaneNewsService,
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

  // D1: gives the chat a goal. Someone who has not heard from us gets the
  // opening message; anyone else is written to about the new goal.
  async startChat({
    workspaceId,
    userId,
    projectId,
    candidateIds,
    goal,
    interviewSlots,
    interviewWith,
  }: {
    workspaceId: string;
    userId?: string | null;
    projectId: string;
    candidateIds: string[];
    goal: string;
    interviewSlots?: CandidateInterviewSlot[];
    interviewWith?: CandidateInterviewWith;
  }): Promise<{ started: string[]; skipped: string[]; rejected: string[] }> {
    const sharesSlots = interviewSlots !== undefined;

    if (sharesSlots) {
      const slotProblem = validateInterviewSlots(interviewSlots);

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

    // Queueing a stopped or closed chat would either be dropped later or, worse,
    // message someone who opted out, so it is refused here with a reason.
    const startable = candidates.filter((candidate) => {
      if (getChatStartRefusal(candidate) !== null) {
        rejected.push(candidate.id);

        return false;
      }

      return true;
    });
    const isNew = (candidate: CandidateRecord) =>
      !this.hasHeardFromUs(candidate);

    // Same spread as start-chats-queue-by-candidate-ids, so WhatsApp numbers
    // are not burst with opening messages
    const openingDelays = computeStartChatSpreadDelaysMs({
      candidateCount: startable.filter(isNew).length,
      minutesPerMessage:
        project?.startChatSpreadMinutesPerMessage ??
        DEFAULT_START_CHAT_SPREAD_MINUTES_PER_MESSAGE,
      maxSpreadMinutes:
        project?.startChatMaxSpreadMinutes ??
        DEFAULT_START_CHAT_MAX_SPREAD_MINUTES,
    });
    const roundId = randomUUID();

    for (const candidate of startable) {
      const turnId = randomUUID();
      const isOpening = isNew(candidate);

      try {
        const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};

        await this.updateFlags(workspaceId, candidate, {
          goal,
          // A new round replaces the old one, so a slot booked in the previous
          // round must not keep blocking it for everyone else.
          ...(sharesSlots && {
            interviewRound: {
              roundId,
              slots: interviewSlots,
              ...(interviewWith && { interviewWith }),
            },
            bookedSlot: null,
            wakeUps: this.withoutInterviewReminders(flags),
          }),
        });
        // Recorded first: the job rewrites the flags and would drop the turn
        await this.recordLaneTurn({
          workspaceId,
          candidate,
          turn: {
            turnId,
            stage: CHAT_CONTROL,
            reason: 'stage_start',
            requestedAt: new Date().toISOString(),
            state: 'queued',
            updatedAt: new Date().toISOString(),
            ...(sharesSlots && { sharesSlots }),
          },
        });
        await this.updateChat.createInterimChatQueue(
          isOpening
            ? CHAT_CONTROL
            : `[Arxena] Your goal in this chat is now: ${goal}. Write to the candidate about it now, in your own words.`,
          candidate.id,
          apiToken,
          {
            delayMs: capSimulationDelay(
              isOpening ? (openingDelays.shift() ?? 0) : 0,
            ),
            laneTurnId: turnId,
          },
        );
        started.push(candidate.id);
        await this.publishNews(workspaceId, candidate, {
          id: `${turnId}:started`,
          text: `The chat was given this goal: ${goal}`,
          isQuiet: true,
        });
      } catch (error) {
        this.logger.error(
          `Failed to start the chat for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        skipped.push(candidate.id);
        await this.publishNews(workspaceId, candidate, {
          id: `${turnId}:failed`,
          text: `The chat could not be started: ${error instanceof Error ? error.message : String(error)}.`,
        });
      }
    }

    return { started, skipped, rejected };
  }

  private hasHeardFromUs(candidate: CandidateRecord): boolean {
    const status = candidate.candConversationStatus;

    // The first message sets the status. Older candidates may have none, so for
    // them the chat being on is the only sign.
    return status
      ? status !== 'NOT_CONTACTED'
      : isCandidateChatOn(parseCandidateFlags(candidate.candidateFlags) ?? {});
  }

  private withoutInterviewReminders(flags: CandidateFlags): CandidateWakeUp[] {
    return (flags.wakeUps ?? []).filter(
      ({ kind }) => !INTERVIEW_REMINDER_KINDS.includes(kind),
    );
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
    note,
  }: {
    workspaceId: string;
    candidateId: string;
    kind: CandidateWakeUpKind;
    at: Date;
    note?: string | null;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const pending = flags.wakeUps ?? [];
    // Two follow-ups due at the same moment share one job, so they are one entry
    const sameMoment = pending.find(
      (entry) => entry.kind === kind && entry.at === at.toISOString(),
    );
    const notes = [sameMoment?.note, note].filter(
      (line, index, lines) => !!line && lines.indexOf(line) === index,
    );
    const wakeUp: CandidateWakeUp = {
      kind,
      at: at.toISOString(),
      scheduledAt: new Date().toISOString(),
      note: notes.length > 0 ? notes.join('\n') : null,
    };

    await this.updateFlags(workspaceId, candidate, {
      wakeUps: [...pending.filter((entry) => entry !== sameMoment), wakeUp],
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

  // Moves a pending follow-up, or closes it when no time is given. The job
  // re-checks the list, so removing the entry is enough.
  async changeWakeUp({
    workspaceId,
    candidateId,
    reminderId,
    at,
    note,
  }: {
    workspaceId: string;
    candidateId: string;
    reminderId: string;
    at?: Date;
    note?: string | null;
  }): Promise<boolean> {
    const candidate = await this.findCandidate(workspaceId, candidateId);
    const pending =
      parseCandidateFlags(candidate?.candidateFlags)?.wakeUps ?? [];
    const wakeUp = pending.find(
      (entry) => getCandidateWakeUpId(entry) === reminderId,
    );

    if (!candidate || !wakeUp) {
      return false;
    }

    await this.updateFlags(workspaceId, candidate, {
      wakeUps: pending.filter((entry) => entry !== wakeUp),
    });

    if (at) {
      const isInterviewReminder = INTERVIEW_REMINDER_KINDS.includes(
        wakeUp.kind,
      );

      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        // The one-hour reminder may go out at night; a moved one may not
        kind: isInterviewReminder ? 'scheduled_action' : wakeUp.kind,
        at,
        note:
          note ??
          (isInterviewReminder
            ? `Remind the candidate about their interview. ${wakeUp.note ?? ''}`.trim()
            : wakeUp.note),
      });
    }

    return true;
  }

  // Delayed jobs live in Redis. A flush loses every candidate follow-up, and
  // unlike agent tasks nothing re-queued them, so a follow-up or an interview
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

    if (flags.stopChat === true) {
      this.logger.log(
        `Skipped ${wakeUp.kind} for candidate ${candidate.id}: chat stopped`,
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
      buildWakeUpPrompt(wakeUp),
      candidate.id,
      apiToken,
      { jobKey: getCandidateWakeUpId(wakeUp) },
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
      { awaitingHuman, statusNote: question },
      'NEEDS_RECRUITER',
      'candidate_chat',
    );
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
    statusNote: string | null;
    stopChat: boolean;
    isChatOn: boolean;
    goal: string | null;
    awaitingHuman: CandidateAwaitingHuman | null;
    bookedSlot: CandidateBookedSlot | null;
    interviewRound: CandidateInterviewRound | null;
    wakeUps: Array<CandidateWakeUp & { reminderId: string }>;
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
      statusNote: flags.statusNote ?? null,
      stopChat: flags.stopChat === true,
      isChatOn: isCandidateChatOn(flags),
      goal: flags.goal ?? null,
      awaitingHuman: flags.awaitingHuman ?? null,
      bookedSlot: flags.bookedSlot ?? null,
      interviewRound: flags.interviewRound ?? null,
      wakeUps: (flags.wakeUps ?? []).map((wakeUp) => ({
        ...wakeUp,
        reminderId: getCandidateWakeUpId(wakeUp),
      })),
      laneTurns: flags.laneTurns ?? [],
      screening: screening.plan
        ? {
            hasPlan: true,
            answered: screening.answers.length,
            total: screening.plan.questions.length,
            outcome: screening.outcome,
          }
        : null,
    };
  }

  // What the candidate chat should find out, or null when nothing was set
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

  // Called by the candidate chat's save_answer tool
  async saveScreeningAnswer(input: {
    workspaceId: string;
    candidateId: string;
    question: string;
    answer: string;
  }): Promise<SavedScreeningAnswer | null> {
    return this.candidateScreeningService.saveAnswer(input);
  }

  // D9: the main agent never writes to the candidate. Whatever it wants said or
  // done goes to a fresh turn of the candidate chat. A stop is final until the
  // recruiter lifts it, so a stopped chat needs resumeStoppedChat.
  async messageCandidateChat({
    workspaceId,
    userId,
    candidateId,
    instruction,
    answersOpenQuestion = false,
    appliesToAllCandidates = false,
    resumeStoppedChat = false,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidateId: string;
    instruction: string;
    answersOpenQuestion?: boolean;
    appliesToAllCandidates?: boolean;
    resumeStoppedChat?: boolean;
  }): Promise<{ question: string | null; turnId: string }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const isStopped = flags.stopChat === true;

    // Holds whatever the recruiter or the agent asks: resuming a stopped chat
    // is not a way round it
    if (candidate.candConversationStatus === 'CANDIDATE_OPTED_OUT') {
      throw new Error(
        'They asked us to stop all messages, so nothing can be sent, even if the recruiter asks. Tell the recruiter: only they can lift this, by changing the status on the candidate record themselves.',
      );
    }

    if (candidate.candConversationStatus === 'WRONG_CONTACT') {
      throw new Error(
        'This number belongs to someone else, so nothing can be sent. Ask the recruiter for the right number.',
      );
    }

    if (isStopped && !resumeStoppedChat) {
      throw new Error(
        'The chat is stopped. Only if the recruiter asked to restart it, call again with resumeStoppedChat.',
      );
    }

    const awaitingHuman = answersOpenQuestion ? flags.awaitingHuman : null;
    const question = awaitingHuman?.question ?? null;

    if (appliesToAllCandidates && candidate.projectId) {
      await this.appendToCandidateGuidance({
        workspaceId,
        projectId: candidate.projectId,
        line: question ? `Q: ${question} A: ${instruction}` : instruction,
      });
    }

    if (isStopped || awaitingHuman) {
      const previousStatus = awaitingHuman?.previousConversationStatus;
      // Back to where the conversation was before the question
      const restoredStatus = isCandidateConversationStatus(previousStatus)
        ? previousStatus
        : 'TALKING';

      await this.updateFlags(
        workspaceId,
        candidate,
        {
          ...(isStopped && { stopChat: false, wakeUps: [] }),
          ...(awaitingHuman && { awaitingHuman: null }),
        },
        awaitingHuman && candidate.candConversationStatus === 'NEEDS_RECRUITER'
          ? restoredStatus
          : undefined,
        'recruiter',
      );
    }

    const turnId = await this.queueLaneTurn({
      workspaceId,
      userId,
      candidate,
      prompt: [
        '[Arxena]',
        ...(isStopped ? ['The recruiter has restarted this chat.'] : []),
        ...(question
          ? [`This answers the candidate's question "${question}".`]
          : []),
        `From the recruiter: ${instruction}`,
        'Act on it now, in your own words.',
      ].join(' '),
    });

    await this.publishNews(workspaceId, candidate, {
      id: `${turnId}:instruction`,
      text: `Their chat was told: ${instruction}`,
      isQuiet: true,
    });

    return { question, turnId };
  }

  // Drops what the chat was asked to do without stopping it: it still answers a
  // candidate who writes.
  async cancelGoal({
    workspaceId,
    candidateId,
    reason,
  }: {
    workspaceId: string;
    candidateId: string;
    reason: string;
  }): Promise<{ isCancelled: boolean }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const laneTurns = flags.laneTurns ?? [];
    const isCancelled =
      !!flags.goal ||
      (flags.wakeUps ?? []).length > 0 ||
      laneTurns.some(({ state }) => state === 'queued');

    if (!isCancelled) {
      return { isCancelled };
    }

    await this.updateFlags(workspaceId, candidate, {
      goal: null,
      wakeUps: [],
      interviewRound: null,
      // The worker drops a queued message whose turn is no longer queued
      laneTurns: laneTurns.map((turn) =>
        turn.state === 'queued'
          ? {
              ...turn,
              state: 'failed' as const,
              error: LANE_TURN_CANCELLED,
              updatedAt: new Date().toISOString(),
            }
          : turn,
      ),
    });

    this.logger.log(
      `Cancelled the goal of the chat with candidate ${candidateId}: ${reason}`,
    );

    return { isCancelled };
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
        'The chat is stopped, so nothing can be scheduled on it.',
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

  // Facts the change listener cannot see: a stage that was queued, an answer
  // that was relayed, a booking written in raw SQL
  private async publishNews(
    workspaceId: string,
    candidate: CandidateRecord,
    event: LaneEvent,
  ): Promise<void> {
    if (!candidate.projectId) {
      return;
    }

    try {
      await this.laneNewsService.publish({
        workspaceId,
        projectId: candidate.projectId,
        lane: 'candidate',
        events: [
          {
            ...event,
            text: `${candidate.name?.trim() || 'A candidate'} (candidateId: ${candidate.id}): ${event.text}`,
          },
        ],
      });
    } catch (error) {
      this.logger.warn(
        `Could not publish news for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  // One place that queues a lane turn and records it, so every relay reports
  // back the same way
  private async queueLaneTurn({
    workspaceId,
    userId,
    candidate,
    prompt,
  }: {
    workspaceId: string;
    userId?: string | null;
    candidate: CandidateRecord;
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

    // Recorded first: the job rewrites the flags and would drop the turn
    await this.recordLaneTurn({
      workspaceId,
      candidate,
      turn: {
        turnId,
        stage: CHAT_CONTROL,
        reason: 'request_info',
        requestedAt: new Date().toISOString(),
        state: 'queued',
        updatedAt: new Date().toISOString(),
      },
    });

    await this.updateChat.createInterimChatQueue(
      prompt,
      candidate.id,
      apiToken,
      { laneTurnId: turnId },
    );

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

    const booking = await withLockedWorkspaceRecords<
      CandidateRecord,
      | { booked: true; slot: CandidateInterviewSlot }
      | { booked: false; reason: string; freeSlots: CandidateInterviewSlot[] }
    >(
      {
        globalWorkspaceOrmManager: this.globalWorkspaceOrmManager,
        workspaceId,
        objectName: 'candidate',
      },
      async (records) => {
        await records.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [
          `interview-slots-${projectId}`,
        ]);

        const rows = await records.query<
          Array<{ id: string; candidateFlags: unknown }>
        >(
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
        // the next booker sees it committed
        await this.updateFlagsInTransaction({
          records,
          candidate,
          patch: {
            bookedSlot: {
              ...offered,
              roundId: round.roundId,
              ...(round.interviewWith && {
                interviewWith: round.interviewWith,
              }),
              bookedAt: new Date().toISOString(),
            },
            statusNote: `Interview booked for ${offered.start} (${offered.timeZone}).`,
          },
          conversationStatus: 'INTERVIEW',
        });

        return { booked: true as const, slot: offered };
      },
    );

    if (booking.booked) {
      await this.publishNews(workspaceId, candidate, {
        id: `${candidateId}:booked:${round.roundId}:${booking.slot.start}`,
        text: `Booked the interview${round.interviewWith ? ` (${round.interviewWith})` : ''}: ${booking.slot.start} to ${booking.slot.end} (${booking.slot.timeZone}).`,
      });
    }

    return booking;
  }

  private async updateFlagsInTransaction({
    records: { findAndLock, update },
    candidate,
    patch,
    conversationStatus,
  }: {
    records: LockedRecords<CandidateRecord>;
    candidate: CandidateRecord;
    patch: Partial<CandidateFlags>;
    conversationStatus: CandidateConversationStatus;
  }): Promise<void> {
    const [fresh] = await findAndLock({ where: { id: candidate.id } });
    const merged = mergeCandidateFlags(
      parseCandidateFlags(fresh?.candidateFlags ?? candidate.candidateFlags),
      {
        ...patch,
        statusSource: 'system',
        statusSetAt: new Date().toISOString(),
      },
    );

    await update([candidate.id], {
      candidateFlags: merged,
      candConversationStatus: conversationStatus,
    } as QueryDeepPartialEntity<CandidateRecord>);

    candidate.candidateFlags = merged;
    candidate.candConversationStatus = conversationStatus;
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

    const queuedForMs =
      Date.now() - new Date(turn.sendAfter ?? turn.requestedAt).getTime();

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

  async markLaneTurnHeld({
    workspaceId,
    candidateId,
    turnId,
    sendAfter,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    sendAfter: string;
  }): Promise<void> {
    await this.updateLaneTurnState({
      workspaceId,
      candidateId,
      turnId,
      state: 'queued',
      sendAfter,
    });
  }

  private async updateLaneTurnState({
    workspaceId,
    candidateId,
    turnId,
    state,
    error,
    sendAfter,
  }: {
    workspaceId: string;
    candidateId: string;
    turnId: string;
    state: CandidateLaneTurn['state'];
    error?: string;
    sendAfter?: string;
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
            ...(sendAfter ? { sendAfter } : {}),
          }
        : turn,
    );

    // Offering times is only a fact once the message is out. A slot the
    // candidate already took says more.
    const hasSharedSlots =
      state === 'sent' &&
      !flags.bookedSlot &&
      laneTurns.some((turn) => turn.turnId === turnId && turn.sharesSlots);

    await this.updateFlags(
      workspaceId,
      candidate,
      {
        laneTurns,
        ...(hasSharedSlots && {
          statusNote: 'Interview times shared, none picked yet.',
        }),
      },
      hasSharedSlots ? 'INTERVIEW' : undefined,
      'recruiter',
    );

    const failedTurn =
      state === 'failed'
        ? laneTurns.find((turn) => turn.turnId === turnId)
        : undefined;

    // The agent was told it is queued and may have told the recruiter it is out
    if (failedTurn) {
      await this.publishNews(workspaceId, candidate, {
        id: `${turnId}:failed`,
        text: `The message did not go out, the candidate got nothing: ${error ?? 'unknown reason'}`,
      });
    }
  }

  async reportMarketingTemplate({
    workspaceId,
    candidateId,
    templateName,
    isBlocked,
  }: {
    workspaceId: string;
    candidateId: string;
    templateName: string | null;
    isBlocked: boolean;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    const outcome = isBlocked ? 'blocked' : 'sent';

    await this.publishNews(workspaceId, candidate, {
      // One alert a day per project, template and outcome, not one per candidate
      id: `marketing-template:${candidate.projectId}:${templateName}:${outcome}`,
      text: `Tell the recruiter: the WhatsApp template ${templateName ? `"${templateName}" ` : ''}sent to them is classed by Meta as MARKETING, not utility. ${
        isBlocked
          ? 'Meta refused to deliver it under its marketing limits, so the candidate got nothing.'
          : 'It went out, but marketing messages are charged at the marketing rate and Meta can hold them back.'
      } The same applies to other candidates on this project who get this template; this is reported once a day.`,
    });
  }

  async reportUndeliveredMessage({
    workspaceId,
    candidateId,
    messageId,
    reason,
  }: {
    workspaceId: string;
    candidateId: string;
    messageId: string;
    reason: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    await this.publishNews(workspaceId, candidate, {
      id: `${messageId}:undelivered`,
      text: `A message we sent did not reach them: ${reason}`,
    });
  }

  async reportIncompleteTemplate({
    workspaceId,
    candidateId,
    reason,
  }: {
    workspaceId: string;
    candidateId: string;
    reason: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      return;
    }

    await this.publishNews(workspaceId, candidate, {
      // A retry that is held for the same reason is not news again that day
      id: `${candidateId}:incomplete-template:${reason}`,
      text: `Tell the recruiter: ${reason} The candidate got nothing, and every message that needs this is held until it is filled in. Ask for what is missing, save it on the project or candidate, then send the message again.`,
    });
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
    const status = await this.candidateJobStatusService.getStatus({
      workspaceId,
      candidateId,
    });

    if (status && (status.isUpdateComingFromRecruiter || inboundText)) {
      const candidate = await this.findCandidate(workspaceId, candidateId);

      if (candidate) {
        await this.publishNews(workspaceId, candidate, {
          id: `${candidateId}:status-asked:${new Date().toISOString()}`,
          text: inboundText
            ? `Wrote on a closed chat: "${inboundText}"`
            : 'Asked for an update on their application, and was told we will come back to them.',
        });
      }
    }

    return status;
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
            // The old note explained the old status
            ...(conversationStatus ? { statusNote: null } : {}),
            ...patch,
            // Every status write records who made it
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

  // The first message to a candidate went out: a fact, so code records it. Any
  // status already set says more and is left alone.
  async recordFirstMessage({
    workspaceId,
    candidateId,
  }: {
    workspaceId: string;
    candidateId: string;
  }): Promise<void> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (
      candidate &&
      (!candidate.candConversationStatus ||
        candidate.candConversationStatus === 'NOT_CONTACTED')
    ) {
      await this.updateFlags(workspaceId, candidate, {}, 'WAITING');
    }
  }

  // Sets the status for candidates of a project, for the main agent's tool and
  // the candidate chat's. Opting out is the one status with a consequence in
  // code: nothing may be sent after it.
  async setConversationStatus({
    workspaceId,
    projectId,
    candidateIds,
    status,
    rejectionReason,
    source = 'recruiter',
  }: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    status: CandidateConversationStatus;
    rejectionReason?: string | null;
    source?: CandidateStatusSource;
  }): Promise<{ updated: string[]; skipped: string[]; optedOut: string[] }> {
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
    const optedOut: string[] = [];
    const stopsChat =
      status === 'CANDIDATE_OPTED_OUT' || status === 'WRONG_CONTACT';

    for (const candidate of candidates) {
      // Only a person editing the record lifts an opt-out
      if (
        source === 'recruiter' &&
        status !== 'CANDIDATE_OPTED_OUT' &&
        candidate.candConversationStatus === 'CANDIDATE_OPTED_OUT'
      ) {
        optedOut.push(candidate.id);
        continue;
      }

      await this.updateFlags(
        workspaceId,
        candidate,
        {
          statusNote: rejectionReason ?? null,
          ...(stopsChat && { stopChat: true, wakeUps: [] }),
        },
        status,
        source,
        getCandidateConversationStatusDefinition(status)?.isTerminal
          ? rejectionReason
          : null,
      );
      updated.push(candidate.id);
    }

    const handled = new Set([...updated, ...optedOut]);

    return {
      updated,
      optedOut,
      skipped: candidateIds.filter((id) => !handled.has(id)),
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
