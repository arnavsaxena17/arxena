import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { OutreachPeopleCacheService } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import { RejudgePeopleService } from 'src/engine/core-modules/sourcing/rejudge/rejudge-people.service';
import { buildTargetSeatMap } from 'src/engine/core-modules/sourcing/target-hunt/build-target-seat-map.util';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const MapTargetSeatsInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe('The project; defaults to the project open'),
  companies: z
    .array(
      z.object({
        name: z
          .string()
          .min(1)
          .describe('Short name as people write it, e.g. "Apollo Hospitals"'),
        alsoKnownAs: z
          .array(z.string())
          .max(8)
          .optional()
          .describe(
            'Other names its people put as employer: brands, subsidiaries, old names, common misspellings',
          ),
        sites: z
          .array(
            z.object({
              name: z
                .string()
                .min(1)
                .describe('Town of the site (hospital, hotel, branch, plant)'),
              nearby: z
                .array(z.string())
                .max(8)
                .optional()
                .describe('Towns and districts its staff live in'),
            }),
          )
          .max(12)
          .optional()
          .describe(
            'The sites, one seat each. Without them a company with one holder counts as filled.',
          ),
      }),
    )
    .min(1)
    .max(25),
});

@Injectable()
export class MapTargetSeatsTool implements Tool {
  description = `For a target hunt: show, per named company, who on the project's tab already holds the senior seat the brief is after, and which companies have nobody. Free; searches nothing.
Per company: seat "filled" or "open" (nobody passes with a head-level title, or a site in sites has no holder near it: sitesWithoutHolder); holders; juniorPasses (passed, but a deputy or manager); nearMisses (senior by title, not passed, with the reason); notYetJudged. A location is where the person lives, so a site match is a guess to confirm, not proof of which site they run.
Call it before a hunt, so nobody already found is searched for again, and after it, to report.`;
  inputSchema = MapTargetSeatsInputZodSchema;

  constructor(
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly rejudgePeopleService: RejudgePeopleService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = MapTargetSeatsInputZodSchema.safeParse(parameters);
    const projectId =
      parsed.success && isNonEmptyString(parsed.data.projectId)
        ? parsed.data.projectId.trim()
        : context.projectId;

    if (!parsed.success || !isNonEmptyString(projectId)) {
      return {
        success: false,
        message: 'Invalid map_target_seats input',
        error: parsed.success
          ? 'projectId is required outside a project'
          : parsed.error.message,
      };
    }

    const { workspaceId, threadId } = context;
    const [cached, verdicts] = await Promise.all([
      this.outreachPeopleCacheService.get(workspaceId, projectId),
      this.rejudgePeopleService.check(workspaceId, projectId, threadId),
    ]);
    const companies = buildTargetSeatMap(
      cached?.people ?? [],
      parsed.data.companies,
    );
    const open = companies
      .filter(({ seat }) => seat === 'open')
      .map(({ company, sitesWithoutHolder }) =>
        sitesWithoutHolder.length > 0
          ? `${company} (${sitesWithoutHolder.join(', ')})`
          : company,
      );
    const notYetJudged = companies.reduce(
      (total, company) => total + company.notYetJudged,
      0,
    );

    return {
      success: true,
      message: [
        `${companies.length - open.length} of ${companies.length} companies have every seat filled.`,
        open.length > 0 ? `Open: ${open.join(', ')}.` : '',
        notYetJudged > 0
          ? `${notYetJudged} people here are not judged yet: call rejudge_project_people with action "run", scope "hunted", then map again.`
          : '',
        (verdicts?.stale.pass ?? 0) > 0
          ? 'Some passes were judged under other must-haves: call rejudge_project_people with action "run" first.'
          : '',
      ]
        .filter((part) => part !== '')
        .join(' '),
      result: { companies, open },
    };
  }
}
