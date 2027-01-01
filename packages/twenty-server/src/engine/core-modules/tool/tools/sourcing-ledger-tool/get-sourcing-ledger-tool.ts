import { Injectable, Optional } from '@nestjs/common';

import { randomUUID } from 'crypto';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import {
  diffMustHaves,
  fingerprintCriteria,
} from 'src/engine/core-modules/judge/criteria-fingerprint.util';
import { buildSnapshotCriteriaFromSpec } from 'src/engine/core-modules/judge/sourcing-judge.service';
import {
  briefOnMandate,
  changedMandateParts,
  mandateFromBrief,
  resolveSourcingSpec,
  specOfDraft,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-spec.util';
import { ProjectSourcingMandateService } from 'src/engine/core-modules/outreach-command/services/project-sourcing-mandate.service';
import { SourcingBudgetService } from 'src/engine/core-modules/outreach-command/services/sourcing-budget.service';
import { SourcingLedgerService } from 'src/engine/core-modules/outreach-command/services/sourcing-ledger.service';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import {
  computePairFunnel,
  computeSourcingFrontier,
  computeSourcingFunnel,
  latestBriefForThread,
  latestBriefFromOtherThread,
  mergeSourcingBrief,
  normalizeSourcingBriefDraft,
  type SourcingBrief,
  type SourcingLedgerEvent,
} from 'src/engine/core-modules/outreach-command/utils/sourcing-ledger.util';
import { SOURCING_SOURCES } from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/sourcing-sources.constant';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const MAX_SEARCHES = 15;
const MAX_EVENTS = 20;
// What a compact read keeps. A steering loop reads counts, not history, so the
// event log goes and the recent searches shrink to the last ten.
const COMPACT_MAX_SEARCHES = 10;
const COMPACT_MAX_FRONTIER_QUERIES = 20;

const SOURCE_KEYS = SOURCING_SOURCES.map((source) => source.key) as [
  string,
  ...string[],
];

// Room for free text: a model cannot count characters, and every refusal costs
// a resend of the whole brief
const MAX_FREE_TEXT_LENGTH = 1000;

const SpecConstraintZodSchema = z.object({
  field: z
    .string()
    .min(1)
    .max(60)
    .describe(
      'A short name for what it is about, e.g. location, licence, travel. Use title for the job title and experience_years for total experience: the search checks read those two.',
    ),
  userWords: z.string().min(1).max(MAX_FREE_TEXT_LENGTH),
  normalized: z.array(z.string().max(120)).max(30).optional(),
  range: z
    .object({
      min: z.number().optional(),
      max: z.number().optional(),
      idealMin: z.number().optional(),
      idealMax: z.number().optional(),
      unit: z
        .string()
        .max(40)
        .optional()
        .describe('What the numbers count, e.g. years, EUR a month, days'),
    })
    .optional()
    .describe(
      'For anything measured. State the unit. min/max are the limits; idealMin..idealMax is the best fit',
    ),
  tiers: z
    .object({
      direct: z.array(z.string().max(120)).max(40).optional(),
      adjacent: z.array(z.string().max(120)).max(40).optional(),
      notRelevant: z.array(z.string().max(120)).max(40).optional(),
    })
    .optional()
    .describe(
      'Where some values fit better than others, such as places or industries: values that fit fully (direct), partly (adjacent) or not at all',
    ),
  weight: z
    .number()
    .min(0)
    .max(100)
    .optional()
    .describe(
      'Soft constraints only: how much it moves the ranking, on the same scale as the scoring dimensions',
    ),
});

const SpecZodSchema = z
  .object({
    hard: z.array(SpecConstraintZodSchema).max(10).optional(),
    soft: z.array(SpecConstraintZodSchema).max(12).optional(),
    exclusions: z.array(SpecConstraintZodSchema).max(12).optional(),
    normalized: z
      .object({
        titles: z.array(z.string().max(120)).max(40).optional(),
        industries: z.array(z.string().max(120)).max(40).optional(),
      })
      .optional(),
    scoring: z
      .object({
        dimensions: z
          .array(
            z.object({
              key: z
                .string()
                .regex(/^[a-z][a-z0-9_]{1,39}$/)
                .describe('A snake_case name for what people are ranked on'),
              weight: z
                .number()
                .min(0)
                .max(100)
                .describe('Relative to the others; 0 leaves it out'),
              anchors: z
                .object({
                  high: z.string().min(1).max(300),
                  mid: z.string().min(1).max(300),
                  low: z.string().min(1).max(300),
                })
                .describe('What a 5, a 3 and a 1 look like for this role'),
            }),
          )
          .max(16)
          .describe(
            'The list replaces the one saved before, so repeat what still holds.',
          ),
      })
      .optional()
      .describe(
        'How passes are ranked: the dimensions you choose for this role, which the model grades 1 to 5 against your anchors. There are no built-in ones: without any, people are ranked on one overall-fit grade.',
      ),
  })
  .describe(
    'The typed requirement. Prefer it over free-text criteria: hard constraints must hold, soft ones rank, exclusions reject. Give a range or tiers where they say what the recruiter means: the judge model reads them, and grades a soft constraint that has one 1 to 5.',
  );

const BriefZodSchema = z.object({
  briefText: z
    .string()
    .max(4000)
    .optional()
    .describe('The brief as the user wrote it, when prose is clearer'),
  requestType: z
    .enum([
      'population',
      'named_role',
      'company_list',
      'scored_list',
      'look_alike',
      'expand',
    ])
    .describe(
      'The kind of request, as the sourcing requirements section names them',
    ),
  target: z
    .number()
    .int()
    .min(1)
    .max(100000)
    .nullable()
    .describe('How many the user asked for; null if they did not say'),
  who: z
    .string()
    .min(1)
    .max(MAX_FREE_TEXT_LENGTH)
    .describe("Who or what is wanted, in the user's words"),
  criteria: z
    .array(
      z.object({
        description: z
          .string()
          .min(1)
          .max(MAX_FREE_TEXT_LENGTH)
          .describe(
            'What a person must be or have. A test the judge can answer about one person, never a note on counting or targets',
          ),
        mustHave: z.boolean(),
      }),
    )
    .max(8),
  geography: z.string().max(200).optional(),
  exclusions: z
    .string()
    .max(300)
    .optional()
    .describe(
      'Kinds of people or companies to reject, comma separated ("sales, HR, trading companies"). Each part is judged as a must-have. Limits on the run (credits, sources, what not to open) go in assumptions.',
    ),
  capsUsd: z
    .object({
      fetch: z.number().min(0).optional(),
      enrich: z.number().min(0).optional(),
      perPair: z
        .number()
        .min(0.005)
        .max(1)
        .optional()
        .describe('Spend cap for one company x role lookup across all sources'),
      run: z
        .number()
        .min(0.01)
        .max(100000)
        .optional()
        .describe(
          'Total spend cap for the whole run. Required for coverage "exhaustive"; the paid tools refuse once it is spent.',
        ),
    })
    .optional(),
  coverage: z
    .enum(['best_effort', 'exhaustive'])
    .optional()
    .describe(
      'best_effort stops at the target; exhaustive runs until every planned query ran and every company x role pair is terminal, or the run cap is hit',
    ),
  universe: z
    .object({
      kind: z.enum(['project', 'view', 'list', 'lens_set', 'other']).optional(),
      count: z.number().int().min(0).max(1000000).optional(),
      note: z.string().max(300).optional(),
    })
    .optional()
    .describe(
      'What "everything" means for an exhaustive run: the project list, a saved view, a frozen lens set, with its count',
    ),
  queries: z
    .array(
      z.object({
        source: z.enum(SOURCE_KEYS).optional(),
        query: z.string().min(1).max(MAX_FREE_TEXT_LENGTH),
        slice: z.string().max(120).optional(),
        role: z.string().max(120).optional(),
        entity: z.enum(['company', 'people']).optional(),
      }),
    )
    .max(50)
    .optional()
    .describe(
      'Planned (source, query) pairs for an exhaustive population run. The ledger compares them with the searches that ran and returns the unattempted ones',
    ),
  destination: z.string().max(200).optional(),
  assumptions: z
    .array(z.string().max(MAX_FREE_TEXT_LENGTH))
    .max(10)
    .describe('Defaults you chose and told the user about instead of asking'),
  persona: z.enum(['sales', 'exec_search']).optional(),
  targetType: z
    .enum(['decision_maker', 'incumbent', 'candidate_pool'])
    .optional()
    .describe(
      'Who the people are: decision_maker (sales), incumbent (the person in the role now), candidate_pool (people who could take the role elsewhere). candidate_pool means the named company is the client, not the employer to search',
    ),
  roles: z.array(z.string().min(1)).max(10).optional(),
  thresholds: z
    .object({
      minConfidence: z.enum(['high', 'medium', 'low']).optional(),
      freshnessDays: z.number().int().min(1).max(3650).optional(),
    })
    .optional(),
  sources: z
    .array(z.enum(SOURCE_KEYS))
    .min(1)
    .optional()
    .describe(
      'The data sources the user picked at the start. Search tools for any other source refuse while this brief stands.',
    ),
  confidential: z
    .boolean()
    .optional()
    .describe(
      'Client-confidential project: no workspace cache reads or writes',
    ),
  naukriProfileCredits: z
    .number()
    .int()
    .min(0)
    .max(1000)
    .optional()
    .describe(
      'Resdex full profiles (phone, email, CV) this run may open; each costs a Naukri credit. Record only a number the recruiter agreed: without one, none is opened.',
    ),
  spec: SpecZodSchema.optional(),
});

export const GetSourcingLedgerInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'Project id. Defaults to the project the user is looking at (browsing context); pass it only to read another project',
    ),
  target: z
    .number()
    .int()
    .min(1)
    .max(100000)
    .optional()
    .describe('How many people the user asked for: adds the shortfall'),
  roles: z
    .array(z.string().min(1).max(200))
    .max(10)
    .optional()
    .describe(
      'The role set to measure coverage for. Defaults to the brief roles. Pass it when reading a second role run, so the coverage line is not mixed with an earlier one.',
    ),
  brief: z
    .union([z.string().min(1).max(4000), BriefZodSchema.partial()])
    .optional()
    .describe(
      'Write the brief once the requirements are settled (before the first search): what was asked, the criteria, the caps, the sources the user picked, the coverage intent and the defaults you chose. Pass an object with these keys: requestType ("population"|"named_role"|"company_list"|"scored_list"|"look_alike"|"expand"), target, who, criteria [{description, mustHave}], geography, exclusions, capsUsd {fetch, enrich, perPair, run}, coverage ("best_effort"|"exhaustive"), universe {kind, count, note}, queries [{source, query, slice, role, entity}], destination, assumptions, persona ("sales"|"exec_search"), targetType ("decision_maker"|"incumbent"|"candidate_pool"), roles string[], thresholds {minConfidence, freshnessDays}, sources (keys: internal-index, bright-data, serp, harvest, linkedin, apollo, exa, wikidata, naukri), confidential, naukriProfileCredits (Resdex full profiles the recruiter agreed to open; none without it). A plain string is accepted as the brief text. A brief is merged over the latest one of this chat and the requirement saved on the project, so pass only what changed. For a one-off task (fetching CVs, opening named profiles) pass only its run settings: target, credits, caps, assumptions. The final report quotes it.',
    ),
  criteriaChangeReason: z
    .string()
    .max(MAX_FREE_TEXT_LENGTH)
    .optional()
    .describe(
      'Required when the brief changes the requirement saved on the project (who, must-haves, preferences, exclusions, scoring, geography): quote the words of the recruiter that change it. Too few passes is not a reason, and neither is your own reading of an older brief.',
    ),
  keepAsDraft: z
    .boolean()
    .optional()
    .describe(
      "Keep this brief's requirement to this conversation instead of making it the project's mandate. Use it only to try a different requirement the recruiter has not accepted; everyone on the tab stays judged against the project's mandate.",
    ),
  newRun: z
    .boolean()
    .optional()
    .describe(
      'Start a new budget window for this project and reset the run spend. Use it only when the user starts a new exhaustive run; raising a cap mid-run must not reset what was already spent.',
    ),
  stoppedBecause: z
    .string()
    .max(MAX_FREE_TEXT_LENGTH)
    .optional()
    .describe(
      'Pass this when you stop short of the target: one sentence on why (a source hit its cap, the last round added too few, the budget ran out). It is written to the ledger and returned with the table.',
    ),
  detail: z
    .enum(['compact', 'full'])
    .optional()
    .describe(
      'How much history to return. "full" (default, except when saving a brief) returns every event and up to 15 searches. "compact" drops the event log and brief text, keeps the last 10 searches, and trims the frontier to counts plus the first 20 unattempted queries: it is the right read when deciding the next search, because the funnel, shortfall and budget are the whole signal.',
    ),
});

@Injectable()
export class GetSourcingLedgerTool implements Tool {
  description = `The sourcing run so far, as one small table built from data and not from memory: every search recorded for the project (source, query, rows returned, in-query duplicates, rows new to the tab, rows already there, spend), every scoring run and profile fetch, and the funnel now (rows, with a LinkedIn URL, with a profile, pass / unknown / fail, qualified = a pass whose row shows a LinkedIn URL, phone or email, awaiting a profile). A Resdex pass shows no contact until its profile is opened: for a target of people who pass, count passed, not qualified. For a company x role run it returns the pairs for the requested roles: counts by final state (found, none_found, ambiguous, unresolvable, excluded), by rung and by source, cost, top reasons, and the coverage line. For an exhaustive run it also returns the frontier: each planned query, whether it ran, and the unattempted ones; and the run budget (cap, spent, remaining). Pass target to get the shortfall, roles to measure one role set, and brief once when the requirements are settled, including coverage "exhaustive", universe, queries and capsUsd.run. Call it before deciding whether to search again and when you stop short: pass stoppedBecause then, and write the final report from this result. Pass newRun to start a new budget window for a new exhaustive run; raising a cap mid-run keeps the spend. Searches appear once they run; one with resumeQueryId still has pages left: pass that id to the tool that ran it to go on from there. Pass detail "compact" while you are still working, to keep only the funnel, shortfall, budget and the next queries.`;

  inputSchema = GetSourcingLedgerInputZodSchema;

  constructor(
    private readonly sourcingLedgerService: SourcingLedgerService,
    private readonly outreachTabService: OutreachTabService,
    // Optional so the tool still reads where no budget store is wired (tests)
    @Optional()
    private readonly sourcingBudgetService?: SourcingBudgetService,
    @Optional()
    private readonly projectSourcingMandateService?: ProjectSourcingMandateService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = GetSourcingLedgerInputZodSchema.safeParse(parameters);

    if (!parsed.success) {
      return {
        success: false,
        message:
          'Invalid get_sourcing_ledger input. Fix only the fields listed in error and call again; the brief is an object (a plain string also works) with keys: requestType, target, who, criteria, geography, exclusions, capsUsd, coverage, universe, queries, destination, assumptions, persona, targetType, roles, ladder, thresholds, sources, confidential, naukriProfileCredits. Pass newRun to start a new budget window.',
        error: parsed.error.message,
      };
    }

    const projectId = parsed.data.projectId ?? context.projectId;
    const { target, stoppedBecause, brief, newRun } = parsed.data;
    const briefDraft = normalizeSourcingBriefDraft(brief);

    if (!projectId) {
      return {
        success: false,
        message:
          'Pass projectId (the id in the browsing context, the project the user is looking at).',
        error: 'projectId is missing',
      };
    }
    const { workspaceId } = context;

    let criteriaChanged:
      | { added: string[]; removed: string[]; next: string }
      | undefined;

    try {
      const [rows, companyRows, ledgerEvents] = await Promise.all([
        this.outreachTabService.getAll({
          workspaceId,
          projectId,
          tab: 'people',
        }),
        this.outreachTabService.getAll({
          workspaceId,
          projectId,
          tab: 'companies',
        }),
        this.sourcingLedgerService.read(workspaceId, projectId),
      ]);
      const funnel = computeSourcingFunnel(rows);

      if (briefDraft !== undefined) {
        // Only this thread's brief is refined; another thread's is another
        // request and must not lend it sources, roles or assumptions
        const previousBrief: SourcingBrief | undefined = latestBriefForThread(
          await this.sourcingLedgerService.read(workspaceId, projectId),
          context.threadId,
        );
        const mandate =
          (await this.projectSourcingMandateService?.read(
            workspaceId,
            projectId,
          )) ?? null;
        const keepAsDraft = parsed.data.keepAsDraft === true;
        // A thread trying out its own draft goes on from that draft
        const startsFromMandate =
          mandate !== null && !(keepAsDraft && previousBrief !== undefined);
        const merged: SourcingBrief = {
          ...(startsFromMandate
            ? mergeSourcingBrief(briefOnMandate(previousBrief, mandate), {
                ...briefDraft,
                spec: specOfDraft(briefDraft),
              })
            : mergeSourcingBrief(previousBrief, briefDraft)),
          ...(isNonEmptyString(context.threadId) && {
            threadId: context.threadId,
          }),
        };
        const mustHavesOf = (value: SourcingBrief) =>
          buildSnapshotCriteriaFromSpec(resolveSourcingSpec(value), 'people');
        // The tab is judged against the project's mandate, so a change is
        // measured from it; a project without one falls back to this thread's
        // previous brief
        const previousMustHaves =
          mandate !== null
            ? buildSnapshotCriteriaFromSpec(
                resolveSourcingSpec(undefined, mandate),
                'people',
              )
            : previousBrief !== undefined
              ? mustHavesOf(previousBrief)
              : undefined;

        if (
          previousMustHaves !== undefined &&
          fingerprintCriteria(previousMustHaves) !==
            fingerprintCriteria(mustHavesOf(merged))
        ) {
          const { added, removed } = diffMustHaves(
            previousMustHaves,
            mustHavesOf(merged),
          );

          // Pass criteria drifting between runs is how a target gets met with
          // people the recruiter never asked for
          if (
            removed.length > 0 &&
            !isNonEmptyString(parsed.data.criteriaChangeReason)
          ) {
            return {
              success: false,
              message: `Brief not saved: it drops or rewords must-haves already recorded (${removed.join(' | ')}). Repeat them word for word and add new ones beside them. If the recruiter changed them, pass criteriaChangeReason with what they said.`,
              error: 'must-haves changed without criteriaChangeReason',
              result: { added, removed },
            };
          }

          criteriaChanged = {
            added,
            removed,
            next: `Rows on the tab were judged under the old must-haves. Call rejudge_project_people with action "run" and scope "passes"${removed.length > 0 ? ' ("all" only if the recruiter loosened a must-have, so that failed people may now fit)' : ''} before counting passes or searching on.`,
          };
        }

        const nextMandate = mandateFromBrief(merged, {
          version: (mandate?.version ?? 0) + 1,
          ...(isNonEmptyString(context.threadId) && {
            threadId: context.threadId,
          }),
          ...(isNonEmptyString(parsed.data.criteriaChangeReason) && {
            changeReason: parsed.data.criteriaChangeReason,
          }),
        });
        const changedParts =
          mandate === null ? [] : changedMandateParts(mandate, nextMandate);

        // Everyone on the tab is ranked against the project's requirement, so
        // a side task must not change it by restating it
        if (
          !keepAsDraft &&
          changedParts.length > 0 &&
          !isNonEmptyString(parsed.data.criteriaChangeReason)
        ) {
          return {
            success: false,
            message: `Brief not saved: it changes the project's saved ${changedParts.join(', ')}. Leave those out to keep them; a one-off task needs only its run settings. If the recruiter changed them, pass criteriaChangeReason with what they said.`,
            error: 'project requirement changed without criteriaChangeReason',
            result: { changed: changedParts },
          };
        }

        const previousRunCap = previousBrief?.capsUsd?.run;
        const nextRunCap = merged.capsUsd?.run;

        // Only a new run gets a fresh budget window. Raising a cap mid-run
        // keeps the spend already recorded, so the new cap is still a ceiling.
        // A thread's first brief is a new run.
        const startsNewRun =
          newRun === true ||
          previousBrief === undefined ||
          (nextRunCap !== undefined && previousRunCap === undefined) ||
          (nextRunCap !== undefined &&
            merged.coverage === 'exhaustive' &&
            previousBrief?.coverage !== 'exhaustive');

        if (
          nextRunCap !== undefined &&
          (startsNewRun || merged.budgetRunId === undefined)
        ) {
          merged.budgetRunId = randomUUID();
        }

        await this.sourcingLedgerService.append(workspaceId, projectId, {
          kind: 'brief',
          at: new Date().toISOString(),
          ...merged,
        });

        // The requirement half becomes the project's mandate, which the
        // judge, the rejudge and the UI read; the ledger keeps the history
        if (
          !keepAsDraft &&
          (mandate === null ||
            changedParts.length > 0 ||
            briefDraft.spec?.normalized !== undefined)
        ) {
          await this.projectSourcingMandateService?.save({
            workspaceId,
            projectId,
            mandate: nextMandate,
          });
        }

        if (nextRunCap !== undefined) {
          await this.sourcingBudgetService?.configure({
            workspaceId,
            projectId,
            runCapUsd: nextRunCap,
            budgetRunId: merged.budgetRunId,
          });
        }
      }

      if (stoppedBecause !== undefined) {
        await this.sourcingLedgerService.append(workspaceId, projectId, {
          kind: 'stop',
          at: new Date().toISOString(),
          target: target ?? null,
          qualified: funnel.qualified,
          because: stoppedBecause,
        });
      }

      // newRun with no brief still opens a fresh budget window: the caller is
      // restarting on an existing list, and every row must survive while the
      // spend starts again from zero.
      if (newRun === true && briefDraft === undefined) {
        const startedBrief = latestBriefForThread(
          await this.sourcingLedgerService.read(workspaceId, projectId),
          context.threadId,
        );
        const runCapUsd = startedBrief?.capsUsd?.run;

        if (isDefined(startedBrief) && runCapUsd !== undefined) {
          const budgetRunId = randomUUID();

          await this.sourcingLedgerService.append(workspaceId, projectId, {
            ...startedBrief,
            kind: 'brief',
            at: new Date().toISOString(),
            ...(isNonEmptyString(context.threadId) && {
              threadId: context.threadId,
            }),
            budgetRunId,
          });
          await this.sourcingBudgetService?.configure({
            workspaceId,
            projectId,
            runCapUsd,
            budgetRunId,
          });
        }
      }

      const events = await this.sourcingLedgerService.read(
        workspaceId,
        projectId,
      );
      const latestBrief = latestBriefForThread(events, context.threadId);
      const otherThreadBrief = isDefined(latestBrief)
        ? undefined
        : latestBriefFromOtherThread(events, context.threadId);
      const roleSet = parsed.data.roles ?? latestBrief?.roles;
      // Bright Data estimate samples are a look at a query, not companies the
      // run is working through; counting them made "13 of 48 pairs" of 20
      const pairFunnel = computePairFunnel(
        companyRows.filter((row) => row.otherFields?.probe !== true),
        { roles: roleSet },
      );
      const searchEvents = ledgerEvents.filter(
        (event): event is Extract<SourcingLedgerEvent, { kind: 'search' }> =>
          event.kind === 'search',
      );
      // Saving a brief needs the counts back, not the history
      const compact =
        (parsed.data.detail ??
          (briefDraft !== undefined ? 'compact' : 'full')) === 'compact';
      const maxSearches = compact ? COMPACT_MAX_SEARCHES : MAX_SEARCHES;
      const recentSearches = [...searchEvents].reverse().slice(0, maxSearches);
      const listedQueryIds = new Set<string>();
      const searches = recentSearches.map((event) => {
        // One query leaves an event a page: only its newest says where to go on
        const isNewestOfQuery =
          event.queryId !== undefined && !listedQueryIds.has(event.queryId);

        if (event.queryId !== undefined) {
          listedQueryIds.add(event.queryId);
        }

        const runDuplicateShare =
          event.fetched > 0
            ? Number(
                ((event.fetched - event.newUnique) / event.fetched).toFixed(2),
              )
            : undefined;

        return {
          source: event.source,
          entity: event.entity,
          query: event.query,
          fetched: event.fetched,
          duplicates: event.duplicates,
          duplicateShare:
            event.fetched > 0
              ? Number((event.duplicates / event.fetched).toFixed(2))
              : 0,
          newUnique: event.newUnique,
          alreadyKnown: event.alreadyKnown,
          ...(runDuplicateShare !== undefined && { runDuplicateShare }),
          spentUsd: Number(event.spentUsd.toFixed(3)),
          ...(isNewestOfQuery &&
            event.cursor !== undefined && {
              resumeQueryId: event.queryId,
              pagesLeft: event.pagesLeft ?? null,
            }),
        };
      });
      const dedupe =
        searchEvents.length === 0
          ? undefined
          : (() => {
              const fetched = searchEvents.reduce(
                (sum, event) => sum + event.fetched,
                0,
              );
              const newUnique = searchEvents.reduce(
                (sum, event) => sum + event.newUnique,
                0,
              );
              const alreadyKnown = searchEvents.reduce(
                (sum, event) => sum + event.alreadyKnown,
                0,
              );

              return {
                fetched,
                newUnique,
                alreadyKnown,
                duplicateShare:
                  fetched > 0
                    ? Number(((fetched - newUnique) / fetched).toFixed(2))
                    : 0,
              };
            })();
      const hasQueryPlan = (latestBrief?.queries?.length ?? 0) > 0;
      // A company x role run is covered by its pairs, not by a query plan. The
      // frontier is only the proof for a population run (or for a project
      // with no company rows at all).
      // A brief with roles is a company x role run even before the first pair
      // exists; a population project can have company rows without pairs
      const hasPairCoverage =
        pairFunnel.pairs > 0 || (latestBrief?.roles?.length ?? 0) > 0;
      const frontier =
        hasQueryPlan ||
        (latestBrief?.coverage === 'exhaustive' && !hasPairCoverage)
          ? computeSourcingFrontier({
              coverage: latestBrief?.coverage,
              universe: latestBrief?.universe,
              queries: latestBrief?.queries,
              searches: searchEvents.map((event, index) => ({
                id: `search-${index}`,
                sources: [event.source],
                entity: event.entity,
                query: event.query,
                fetched: event.fetched,
                newUnique: event.newUnique,
                alreadyKnown: event.alreadyKnown,
                spentUsd: event.spentUsd,
              })),
            })
          : undefined;
      let budget = await this.sourcingBudgetService?.getStatus(
        workspaceId,
        projectId,
      );

      // A brief written before the budget store existed (or after a Redis
      // loss) still has its cap: restore the config so the report and the
      // tools see it
      if (
        budget?.runCapUsd === undefined &&
        latestBrief?.capsUsd?.run !== undefined &&
        isDefined(this.sourcingBudgetService)
      ) {
        await this.sourcingBudgetService.configure({
          workspaceId,
          projectId,
          runCapUsd: latestBrief.capsUsd.run,
          budgetRunId: latestBrief.budgetRunId ?? projectId,
        });
        budget = await this.sourcingBudgetService.getStatus(
          workspaceId,
          projectId,
        );
      }
      // Share of people with a profile who qualified: what an awaiting profile
      // is likely to be worth
      const withProfile =
        funnel.withProfile.brightData + funnel.withProfile.harvest;
      const profileYield = withProfile > 0 ? funnel.qualified / withProfile : 0;
      const shortfall =
        target === undefined
          ? undefined
          : {
              target,
              passed: funnel.outcomes.pass,
              shortOfPasses: Math.max(0, target - funnel.outcomes.pass),
              qualified: funnel.qualified,
              short: Math.max(0, target - funnel.qualified),
              expectedFromAwaitingProfile: Math.round(
                funnel.awaitingProfile * profileYield,
              ),
            };
      const coverageBasis = hasQueryPlan
        ? ('queries' as const)
        : hasPairCoverage
          ? ('pairs' as const)
          : ('none' as const);
      const messageParts = [
        companyRows.length > 0 ? pairFunnel.coverageLine : undefined,
        frontier?.coverageLine,
        budget?.runCapUsd !== undefined
          ? `Budget $${budget.spentUsd.toFixed(2)} of $${budget.runCapUsd.toFixed(2)} spent ($${(budget.remainingUsd ?? 0).toFixed(2)} left).`
          : undefined,
        shortfall
          ? `${funnel.outcomes.pass} of ${shortfall.target} pass the brief; ${funnel.qualified} of them qualified (contact shown on the row); ${funnel.awaitingProfile} await a profile (about ${shortfall.expectedFromAwaitingProfile} more expected).`
          : `${funnel.outcomes.pass} pass the brief; ${funnel.qualified} of them qualified (contact shown on the row); ${funnel.awaitingProfile} await a profile.`,
        briefDraft !== undefined && latestBrief?.spec?.scoring === undefined
          ? 'The brief has no spec.scoring.dimensions, so people who pass are ranked on one overall-fit grade, which separates them poorly.'
          : undefined,
      ].filter((part): part is string => part !== undefined);

      return {
        success: true,
        message: messageParts.join(' '),
        result: {
          ...(isDefined(criteriaChanged) && { criteriaChanged }),
          ...(latestBrief
            ? {
                // A compact read keeps the brief's facts but not the prose the
                // model already wrote
                brief: compact
                  ? { ...latestBrief, briefText: undefined }
                  : latestBrief,
              }
            : {}),
          // An earlier request's brief is named, not shown: its sources and
          // assumptions are not this request's plan
          ...(isDefined(otherThreadBrief) && {
            earlierRequestBrief: `${otherThreadBrief.who} (${otherThreadBrief.at.slice(0, 10)}, another chat). Not this request's plan: write a new brief.`,
          }),
          funnel,
          ...(companyRows.length > 0 ? { pairs: pairFunnel } : {}),
          ...(latestBrief?.coverage !== undefined || frontier !== undefined
            ? {
                coverage: {
                  mode: latestBrief?.coverage ?? 'best_effort',
                  // Which matrix proves this run: the planned queries or the
                  // company x role pairs
                  basis: coverageBasis,
                  ...(latestBrief?.universe !== undefined && {
                    universe: latestBrief.universe,
                  }),
                  ...(frontier !== undefined && {
                    // Compact keeps the proof of coverage and the next queries
                    // to run, not the full matrix of what already ran
                    frontier: compact
                      ? {
                          coverage: frontier.coverage,
                          attempted: frontier.attempted,
                          unattempted: frontier.unattempted,
                          unplannedSearches: frontier.unplannedSearches,
                          complete: frontier.complete,
                          coverageLine: frontier.coverageLine,
                          unattemptedQueries: frontier.unattemptedQueries.slice(
                            0,
                            COMPACT_MAX_FRONTIER_QUERIES,
                          ),
                          unattemptedTruncated:
                            frontier.unattemptedQueries.length >
                            COMPACT_MAX_FRONTIER_QUERIES,
                        }
                      : frontier,
                  }),
                },
              }
            : {}),
          ...(budget?.runCapUsd !== undefined ? { budget } : {}),
          ...(dedupe !== undefined ? { dedupe } : {}),
          ...(shortfall ? { shortfall } : {}),
          searches,
          searchesNotShown: Math.max(0, searchEvents.length - maxSearches),
          searchSpendUsd: Number(
            searchEvents
              .reduce((sum, event) => sum + event.spentUsd, 0)
              .toFixed(3),
          ),
          // The event log is history, not steering: compact leaves it out
          ...(compact
            ? {}
            : {
                events: events
                  .filter(
                    (event) =>
                      event.kind !== 'brief' ||
                      !isNonEmptyString(context.threadId) ||
                      event.threadId === context.threadId,
                  )
                  .slice(-MAX_EVENTS),
              }),
        },
      };
    } catch (error) {
      return {
        success: false,
        message: 'get_sourcing_ledger failed',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }
}
