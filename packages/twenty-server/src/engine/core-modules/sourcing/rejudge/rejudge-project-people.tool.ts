import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { isDefined } from 'twenty-shared/utils';
import { z } from 'zod';

import { OutreachAiColumnRunService } from 'src/engine/core-modules/outreach-command/services/outreach-ai-column-run.service';
import {
  RejudgePeopleService,
  type RejudgeScope,
} from 'src/engine/core-modules/sourcing/rejudge/rejudge-people.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

// A tool call waits this long for the background run, then returns; the
// agent calls run again to keep waiting on the same run
const RUN_WAIT_MS = 4 * 60 * 1000;

type RunSummary = ReturnType<OutreachAiColumnRunService['summarize']>;

const RejudgeProjectPeopleInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe('The project; defaults to the project open'),
  action: z
    .enum(['check', 'run', 'rescore'])
    .describe(
      'check: which verdicts were given under other must-haves; changes nothing. run: judge those rows again. rescore: re-rank the rows already judged under the current must-haves from their stored grades, with no model call; use after changing only weights. A new dimension, new anchors, or a preference whose range or tiers are new or changed needs grading: use run with force.',
    ),
  scope: z
    .enum(['passes', 'passes_and_unknown', 'unjudged', 'hunted', 'all'])
    .optional()
    .describe(
      'With run. passes (default): must-haves were added, tightened or only reworded. passes_and_unknown: also the undecided rows. unjudged: only rows never judged, such as people copied from another project. hunted: everyone find_people_by_company added who does not pass yet, on their public work history; also after fetch_linkedin_profiles read more of it. all: the recruiter dropped or loosened a must-have, so failed rows may now pass; slow on a large tab.',
    ),
  force: z
    .boolean()
    .optional()
    .describe(
      "With run. true judges every row in the scope again, including rows already judged under the current must-haves: use after the rows' evidence changed (headline, skills, last active or an AI column filled in), or the brief's scoring dimensions, anchors or preferences did, not the must-haves. Costs a model call per row; check first and tell the recruiter how many rows it covers.",
    ),
  savePasses: z
    .boolean()
    .optional()
    .describe(
      'With run. true: people who newly pass are saved to the CRM and their profiles opened, Resdex ones within naukriProfileCredits. Default false: they stay on the tab.',
    ),
});

const describeJudgeRun = (run: RunSummary): string => {
  const counts = `judged ${run.answered} of ${run.total}: ${run.judge?.newlyPassed ?? 0} newly pass, ${run.judge?.lostPass ?? 0} no longer pass${run.failed > 0 ? `, ${run.failed} got no verdict` : ''}.`;

  switch (run.status) {
    case 'queued':
    case 'running':
      return `Still judging in the background, ${counts}`;
    case 'cancelled':
      return `The recruiter stopped the run; ${counts}`;
    case 'failed':
      return `The run stopped (${run.error ?? 'unknown error'}); ${counts}`;
    default:
      return `Done, ${counts}`;
  }
};

@Injectable()
export class RejudgeProjectPeopleTool implements Tool {
  description = `Check whether the people on a project's tab were judged under the brief's current must-haves, and judge the outdated ones again. Each verdict records the must-haves it was given under; when the brief changes, older verdicts are outdated and must not be counted.
Use action "check" before reporting how many people pass, and after any change to the criteria. If stale.pass is above 0, use action "run". A run judges in the background, 100 people per chunk, and the call waits up to 4 minutes for it: while remainingInScope is above 0, call "run" again with the same scope and it keeps waiting on the same run instead of starting another. The People tab shows the run's progress, and the recruiter can stop it there.
Uses the evidence already on the tab: no search, no Naukri credits. currentPasses counts rows. possibleDuplicates lists passing and undecided rows with the same or a close name: decide from their titles, employers and work history which are one person (a name alone is not proof), report the number of people, not rows, and never report as new someone who already passes. droppedOut lists everyone who passed under the previous must-haves and no longer does, with the reason: do not page through rows or write code to work that out. run.newlyPassedPeople names everyone who passes now and did not before: report those names from here. Rows that lose their pass stay on the tab with the reason; their CRM records are not deleted.`;
  inputSchema = RejudgeProjectPeopleInputZodSchema;

  constructor(
    private readonly rejudgePeopleService: RejudgePeopleService,
    private readonly outreachAiColumnRunService: OutreachAiColumnRunService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = RejudgeProjectPeopleInputZodSchema.safeParse(parameters);
    const projectId =
      parsed.success && isNonEmptyString(parsed.data.projectId)
        ? parsed.data.projectId.trim()
        : context.projectId;

    if (!parsed.success || !isNonEmptyString(projectId)) {
      return {
        success: false,
        message: 'Invalid rejudge_project_people input',
        error: parsed.success
          ? 'projectId is required outside a project'
          : parsed.error.message,
      };
    }

    const { workspaceId, threadId, workspaceMemberId, userId } = context;

    if (parsed.data.action === 'rescore') {
      const rescored = await this.rejudgePeopleService.rescore(
        workspaceId,
        projectId,
        threadId,
      );

      return rescored === undefined
        ? {
            success: false,
            message: 'No requirement to score against: record the brief first.',
            error: 'no brief criteria for this project',
          }
        : {
            success: true,
            message: `Re-ranked ${rescored.rescored} passing and undecided rows. No model was called.${rescored.ungraded > 0 ? ` ${rescored.ungraded} of them have no grade for at least one thing the brief now ranks on, so it did not count for them: action "run" with force grades them.` : ''}`,
            result: rescored,
          };
    }

    let run: RunSummary | undefined;

    if (parsed.data.action === 'run') {
      const started = await this.startOrJoinRun({
        workspaceId,
        projectId,
        scope: parsed.data.scope ?? 'passes',
        force: parsed.data.force === true,
        savePasses: parsed.data.savePasses === true,
        threadId,
        workspaceMemberId,
        userId,
      });

      if ('error' in started) {
        return {
          success: false,
          message: started.error,
          error: started.error,
        };
      }

      run = started.run;
    }

    const check = await this.rejudgePeopleService.check(
      workspaceId,
      projectId,
      threadId,
    );

    if (check === undefined) {
      return {
        success: false,
        message:
          'No must-haves to judge against: record the brief with get_sourcing_ledger first.',
        error: 'no brief criteria for this thread',
      };
    }

    const remainingInScope =
      run === undefined || run.status === 'queued' || run.status === 'running'
        ? (run?.total ?? 0) - (run?.done ?? 0)
        : 0;
    const ran =
      run === undefined
        ? ''
        : run.total === 0
          ? 'Nobody in this scope needed judging again. '
          : `${describeJudgeRun(run)} ${remainingInScope} left in this scope. `;
    const next =
      check.stale.pass > 0
        ? ` ${check.stale.pass} more passes were judged under other must-haves: call action "run" before counting them.`
        : '';

    return {
      success: true,
      message: `${ran}${check.currentPasses} people pass the current must-haves.${next}`,
      result: {
        ...check,
        ...(run !== undefined && {
          run: {
            runId: run.runId,
            status: run.status,
            total: run.total,
            judged: run.answered,
            notJudged: run.failed,
            newlyPassed: run.judge?.newlyPassed ?? 0,
            newlyPassedPeople: run.judge?.newlyPassedPeople ?? [],
            lostPass: run.judge?.lostPass ?? 0,
            remainingInScope,
            ...(run.error !== undefined && { error: run.error }),
          },
        }),
      },
    };
  }

  // A judge run already going for the project is waited on, not doubled
  private async startOrJoinRun({
    workspaceId,
    projectId,
    scope,
    force,
    savePasses,
    threadId,
    workspaceMemberId,
    userId,
  }: {
    workspaceId: string;
    projectId: string;
    scope: RejudgeScope;
    force: boolean;
    savePasses: boolean;
    threadId?: string;
    workspaceMemberId?: string;
    userId?: string;
  }): Promise<{ run: RunSummary } | { error: string }> {
    const active = await this.outreachAiColumnRunService.getActiveRun(
      workspaceId,
      projectId,
    );
    let runId = active?.runId;

    if (isDefined(active) && !isDefined(active.judge)) {
      return {
        error: `An AI column ("${active.filter.name}") is running on this project (${active.done}/${active.total}). Wait for it with get_ai_column_run_status, then judge, so the grades can use its answers.`,
      };
    }

    if (!isDefined(runId)) {
      const rowIds = await this.rejudgePeopleService.rowIdsInScope(
        workspaceId,
        projectId,
        threadId,
        scope,
        { force },
      );

      if (!isDefined(rowIds)) {
        return {
          error:
            'No must-haves to judge against: record the brief with get_sourcing_ledger first.',
        };
      }

      if (rowIds.length === 0) {
        return {
          run: {
            runId: '',
            status: 'completed',
            stalled: false,
            label: 'Judging',
            total: 0,
            done: 0,
            answered: 0,
            failed: 0,
            columnKeys: [],
            written: { ephemeralUpdated: 0, crmUpdated: 0 },
            usage: null,
            failures: [],
          },
        };
      }

      try {
        const started =
          await this.outreachAiColumnRunService.startJudgeForSelection({
            workspaceId,
            projectId,
            rowIds,
            savePassesToCrm: savePasses,
            ...(threadId !== undefined && { threadId }),
            ...(workspaceMemberId !== undefined && { workspaceMemberId }),
            ...(userId !== undefined && { userId }),
          });

        runId = started.runId;
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }

    const finished = await this.outreachAiColumnRunService
      .waitForRun(runId, RUN_WAIT_MS)
      .catch(() => undefined);

    return isDefined(finished)
      ? { run: this.outreachAiColumnRunService.summarize(finished) }
      : { error: 'The judge run expired before it finished. Call run again.' };
  }
}
