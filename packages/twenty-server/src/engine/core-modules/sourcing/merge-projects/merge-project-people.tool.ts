import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import {
  type OutreachEphemeralPerson,
  OutreachPeopleCacheService,
} from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import {
  type OutreachTabRow,
  OutreachTabService,
} from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { mergePeople } from 'src/engine/core-modules/outreach-command/utils/merge-people.util';
import { personIdentityKeys } from 'src/engine/core-modules/outreach-command/utils/person-identity.util';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const MAX_SOURCE_PROJECTS = 20;

const MergeProjectPeopleInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe(
      'The project that receives the people; defaults to the project open',
    ),
  fromProjectIds: z
    .array(z.string().uuid())
    .min(1)
    .max(MAX_SOURCE_PROJECTS)
    .describe('The projects to copy people from. They are left unchanged.'),
  action: z
    .enum(['preview', 'copy'])
    .describe(
      'preview: how many people each project would add; changes nothing. copy: add them.',
    ),
});

type SourceCount = {
  projectId: string;
  people: number;
  alreadyHere: number;
  new: number;
};

// A verdict answers the other project's brief, and a result set belongs to its
// searches: neither means anything here
const isOtherProjectsField = (key: string): boolean =>
  key.startsWith('fitment') ||
  ['sourcingStage', 'resultSetIds', 'firstResultSetId'].includes(key);

const withoutOtherProjectsFields = (
  person: OutreachEphemeralPerson,
  fromProjectId: string,
): OutreachEphemeralPerson => {
  const { sourcingRejectedBy, ...otherFields } = person.otherFields ?? {};
  const rejectedBy = (sourcingRejectedBy as { by?: string } | undefined)?.by;

  return {
    ...person,
    otherFields: {
      ...Object.fromEntries(
        Object.entries(otherFields).filter(
          ([key]) => !isOtherProjectsField(key),
        ),
      ),
      // A person's own no holds in every project
      ...(rejectedBy !== undefined &&
        rejectedBy !== 'judge' && { sourcingRejectedBy }),
      copiedFromProjectId: fromProjectId,
    },
  };
};

const toEphemeralPerson = (row: OutreachTabRow): OutreachEphemeralPerson => ({
  id: `copied-${row.id}`,
  name: row.name,
  title: row.title ?? '',
  ...(row.headline !== undefined && { headline: row.headline }),
  companyId: '',
  companyName: row.companyName ?? '',
  linkedinUrl: row.linkedinUrl ?? '',
  warmPath: '',
  stage: '',
  email: '',
  otherFields: {
    ...(row.locationName !== undefined && { locationName: row.locationName }),
    ...(row.dataSource !== undefined && { dataSource: row.dataSource }),
    ...row.otherFields,
  },
});

const keysOf = (person: OutreachEphemeralPerson): string[] => {
  const uniqueKey = person.otherFields?.uniqueStringKey;

  return [
    ...personIdentityKeys(person),
    ...(isNonEmptyString(uniqueKey) ? [`unique:${uniqueKey}`] : []),
  ];
};

@Injectable()
export class MergeProjectPeopleTool implements Tool {
  description = `Bring people found for the same role in other projects into one project, without duplicates. Use it when a role was sourced under several projects and the recruiter wants one list. Find the projects by name first, and pass only the ones for the same role.
Call "preview" first, then "copy". Someone already on the project is not added again (same profile, email, or name and employer). Verdicts are not copied, since they answer the other project's brief: judge the new rows with rejudge_project_people (action "run", scope "unjudged") before you count passes. No search and no Naukri credits. The other projects keep their people; chats and candidate stages stay there.`;
  inputSchema = MergeProjectPeopleInputZodSchema;

  constructor(
    private readonly outreachPeopleCacheService: OutreachPeopleCacheService,
    private readonly outreachTabService: OutreachTabService,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = MergeProjectPeopleInputZodSchema.safeParse(parameters);
    const projectId =
      parsed.success && isNonEmptyString(parsed.data.projectId)
        ? parsed.data.projectId.trim()
        : context.projectId;

    if (!parsed.success || !isNonEmptyString(projectId)) {
      return {
        success: false,
        message: 'Invalid merge_project_people input',
        error: parsed.success
          ? 'projectId is required outside a project'
          : parsed.error.message,
      };
    }

    const { workspaceId } = context;
    const here = await this.peopleOf(workspaceId, projectId);
    const seen = new Set([...here.tab, ...here.saved].flatMap(keysOf));
    const added: OutreachEphemeralPerson[] = [];
    const sources: SourceCount[] = [];

    for (const fromProjectId of new Set(parsed.data.fromProjectIds)) {
      if (fromProjectId === projectId) {
        continue;
      }

      const { tab, saved } = await this.peopleOf(workspaceId, fromProjectId);
      const people = [...tab, ...saved];
      const fresh: OutreachEphemeralPerson[] = [];

      for (const person of people) {
        const keys = keysOf(person);

        if (!keys.some((key) => seen.has(key))) {
          fresh.push(withoutOtherProjectsFields(person, fromProjectId));
        }

        keys.forEach((key) => seen.add(key));
      }

      added.push(...fresh);
      sources.push({
        projectId: fromProjectId,
        people: people.length,
        alreadyHere: people.length - fresh.length,
        new: fresh.length,
      });
    }

    if (parsed.data.action === 'preview' || added.length === 0) {
      return {
        success: true,
        message: `${added.length} people would be new on this project. Nothing was changed.`,
        result: { newPeople: added.length, sources },
      };
    }

    // Read again: a search may have written rows in the meantime
    const current =
      (await this.outreachPeopleCacheService.get(workspaceId, projectId))
        ?.people ?? [];

    await this.outreachPeopleCacheService.set(
      workspaceId,
      projectId,
      mergePeople(current, added),
    );

    return {
      success: true,
      message: `Added ${added.length} people to this project. They are not judged yet: call rejudge_project_people with action "run" and scope "unjudged" until none remain, then report the passes.`,
      result: { newPeople: added.length, sources },
    };
  }

  // The tab holds the fuller row; the CRM adds people whose tab has expired
  private async peopleOf(workspaceId: string, projectId: string) {
    const [payload, rows] = await Promise.all([
      this.outreachPeopleCacheService.get(workspaceId, projectId),
      this.outreachTabService.getAll({
        workspaceId,
        projectId,
        tab: 'people',
      }),
    ]);
    const tab = payload?.people ?? [];
    const tabKeys = new Set(tab.flatMap(keysOf));

    return {
      tab,
      saved: rows
        // A saved record with only a name cannot be matched or judged
        .filter(
          (row) =>
            row.source === 'crm' &&
            [row.title, row.companyName, row.linkedinUrl].some(
              isNonEmptyString,
            ),
        )
        .map(toEphemeralPerson)
        .filter((person) => !keysOf(person).some((key) => tabKeys.has(key))),
    };
  }
}
