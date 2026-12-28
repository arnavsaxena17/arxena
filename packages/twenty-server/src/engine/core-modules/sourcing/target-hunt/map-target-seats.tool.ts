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
      }),
    )
    .min(1)
    .max(25),
});

@Injectable()
export class MapTargetSeatsTool implements Tool {
  description = `List who the project's tab already holds at each named company: name, title, employer as written, location, years, and how they were judged against the brief (pass, unknown, not_judged, fail with the reason). Free; searches nothing.
Read the titles yourself to tell who holds the role, who is a level below, and which companies or sites have nobody. A location is where the person lives, so it hints at a site and does not prove it. total counts everyone; the list stops at 25 a company, best outcome first.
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
    const people = companies.flatMap((company) => company.people);
    const notYetJudged = people.filter(
      ({ outcome }) => outcome === 'not_judged',
    ).length;

    return {
      success: true,
      message: [
        `${companies.filter(({ total }) => total > 0).length} of ${companies.length} companies have someone on the tab.`,
        notYetJudged > 0
          ? `${notYetJudged} people here are not judged yet: call rejudge_project_people with action "run", scope "hunted", then map again.`
          : '',
        (verdicts?.stale.pass ?? 0) > 0
          ? 'Some passes were judged under other must-haves: call rejudge_project_people with action "run" first.'
          : '',
      ]
        .filter((part) => part !== '')
        .join(' '),
      result: { companies },
    };
  }
}
