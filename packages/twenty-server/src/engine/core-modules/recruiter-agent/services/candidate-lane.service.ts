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
  type CandidateConversationStatus,
  type CandidateFlags,
  isCandidateConversationStatus,
  type CandidateInterviewSlot,
  type CandidateWakeUp,
  type CandidateWakeUpKind,
  mergeCandidateFlags,
  parseCandidateFlags,
} from 'twenty-shared/arx';
import { DataSource, In, type ObjectLiteral } from 'typeorm';

import {
  computeStartChatSpreadDelaysMs,
  DEFAULT_START_CHAT_MAX_SPREAD_MINUTES,
  DEFAULT_START_CHAT_SPREAD_MINUTES_PER_MESSAGE,
} from 'src/engine/core-modules/arx-chat/services/candidate-engagement/start-chat-spread.util';
import { UpdateChat } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/update-chat';
import { InjectMessageQueue } from 'src/engine/core-modules/message-queue/decorators/message-queue.decorator';
import { MessageQueue } from 'src/engine/core-modules/message-queue/message-queue.constants';
import { MessageQueueService } from 'src/engine/core-modules/message-queue/services/message-queue.service';
import { CANDIDATE_WAKE_JOB_NAME } from 'src/engine/core-modules/recruiter-agent/constants/recruiter-agent-job-names.constant';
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
import { computeNightBefore } from 'src/engine/core-modules/recruiter-agent/utils/compute-night-before.util';
import {
  buildWakeUpPrompt,
  findBookedSlotConflict,
  isSlotOffered,
} from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane.util';
import { GlobalWorkspaceOrmManager } from 'src/engine/twenty-orm/global-workspace-datasource/global-workspace-orm.manager';
import { buildSystemAuthContext } from 'src/engine/twenty-orm/utils/build-system-auth-context.util';
import { getWorkspaceSchemaName } from 'src/engine/workspace-datasource/utils/get-workspace-schema-name.util';

export const CANDIDATE_CHAT_STAGES = [
  'startChat',
  'startVideoInterviewChat',
  'startMeetingSchedulingChat',
] as const;

export type CandidateChatStage = (typeof CANDIDATE_CHAT_STAGES)[number];

const AWAITING_HUMAN_HOLDING_DELAY_MS = 24 * 60 * 60 * 1000;
const ONE_HOUR_MS = 60 * 60 * 1000;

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
  specificCriteria?: string | null;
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
    private readonly updateChat: UpdateChat,
    @InjectDataSource()
    private readonly dataSource: DataSource,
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
  }: {
    workspaceId: string;
    userId?: string | null;
    projectId: string;
    candidateIds: string[];
    stage: CandidateChatStage;
    interviewSlots?: CandidateInterviewSlot[];
  }): Promise<{ started: string[]; skipped: string[] }> {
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

    if (
      stage === 'startMeetingSchedulingChat' &&
      interviewSlots &&
      interviewSlots.length > 0
    ) {
      const roundId = randomUUID();

      for (const candidate of candidates) {
        await this.updateFlags(
          workspaceId,
          candidate,
          { interviewRound: { roundId, slots: interviewSlots } },
          'INTERVIEW_SLOTS_SHARED',
        );
      }
    }

    // Same spread as start-chats-queue-by-candidate-ids, so WhatsApp numbers
    // are not burst
    const delays =
      stage === 'startChat'
        ? computeStartChatSpreadDelaysMs({
            candidateCount: candidates.length,
            minutesPerMessage:
              project?.startChatSpreadMinutesPerMessage ??
              DEFAULT_START_CHAT_SPREAD_MINUTES_PER_MESSAGE,
            maxSpreadMinutes:
              project?.startChatMaxSpreadMinutes ??
              DEFAULT_START_CHAT_MAX_SPREAD_MINUTES,
          })
        : [];

    for (const [index, candidate] of candidates.entries()) {
      try {
        await this.updateChat.createInterimChatQueue(
          stage,
          candidate.id,
          apiToken,
          { delayMs: delays[index] ?? 0, chatControlType: stage },
        );
        started.push(candidate.id);
      } catch (error) {
        this.logger.error(
          `Failed to start ${stage} for candidate ${candidate.id}: ${error instanceof Error ? error.message : String(error)}`,
        );
        skipped.push(candidate.id);
      }
    }

    return { started, skipped };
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

    await this.messageQueueService.add<CandidateWakeJobData>(
      CANDIDATE_WAKE_JOB_NAME,
      { workspaceId, candidateId, kind, at: wakeUp.at },
      {
        id: buildCandidateWakeJobId(candidateId, kind, wakeUp.at),
        delay: computeDelayMs(wakeUp.at),
      },
    );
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

    if (nightBefore.getTime() > Date.now()) {
      await this.scheduleWakeUp({
        workspaceId,
        candidateId,
        kind: 'interview_reminder_night_before',
        at: nightBefore,
        note,
      });
    }

    if (oneHourBefore.getTime() > Date.now()) {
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
  }): Promise<{ question: string | null }> {
    const candidate = await this.findCandidate(workspaceId, candidateId);

    if (!candidate) {
      throw new Error(`Candidate ${candidateId} not found`);
    }

    const flags = parseCandidateFlags(candidate.candidateFlags) ?? {};
    const question = flags.awaitingHuman?.question ?? null;

    if (appliesToAllCandidates && candidate.projectId) {
      await this.appendToProjectBrief({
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

    const apiToken = await this.recruiterApiTokenService.getToken({
      workspaceId,
      userId,
    });

    if (!apiToken) {
      throw new Error('No API token available for this workspace');
    }

    await this.updateChat.createInterimChatQueue(
      `[Arxena] The recruiter answered the candidate's question${question ? ` "${question}"` : ''}: ${answer}. Pass this on to the candidate in your own words and carry on the conversation.`,
      candidate.id,
      apiToken,
      { chatControlType: flags.lastEngagementChatControl ?? 'startChat' },
    );

    return { question };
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

    if (!round) {
      // No round was set up for this candidate: nothing to check against
      return {
        booked: true,
        slot: { start, end: start, timeZone: 'UTC' },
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

      // Written through the ORM, still under the lock, so the candidate
      // listener sees the booking (D4) and the next booker sees it committed
      await this.updateFlags(
        workspaceId,
        candidate,
        {
          bookedSlot: {
            ...offered,
            roundId: round.roundId,
            bookedAt: new Date().toISOString(),
          },
        },
        'INTERVIEW_SCHEDULED',
      );

      return { booked: true as const, slot: offered };
    });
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

  private async appendToProjectBrief({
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
        const existing = project.specificCriteria?.trim();

        await repository.update(projectId, {
          specificCriteria: existing ? `${existing}\n${dated}` : dated,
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
          patch,
        );

        await repository.update(candidate.id, {
          candidateFlags: merged,
          ...(conversationStatus
            ? { candConversationStatus: conversationStatus }
            : {}),
        });
        candidate.candidateFlags = merged;

        if (conversationStatus) {
          candidate.candConversationStatus = conversationStatus;
        }
      },
    );
  }

  // Sets the status for candidates of a project; the agent's tool and the
  // candidate lane use it for facts the transcript classifier cannot see
  async setConversationStatus({
    workspaceId,
    projectId,
    candidateIds,
    status,
  }: {
    workspaceId: string;
    projectId?: string | null;
    candidateIds: string[];
    status: CandidateConversationStatus;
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
