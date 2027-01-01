import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { type OutreachRow } from 'src/engine/core-modules/outreach-command/rows/outreach-rows.types';
import { type OutreachEphemeralPerson } from 'src/engine/core-modules/outreach-command/services/outreach-people-cache.service';
import {
  OutreachTabService,
  type OutreachTabRow,
} from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import {
  MAX_SEARCHES_PER_CALL,
  runFindAgainSearches,
} from 'src/engine/core-modules/sourcing/enrich/run-find-again-searches.util';
import {
  buildNaukriSearchTools,
  naukriAccountId,
} from 'src/engine/core-modules/sourcing/search-tools/naukri-search.tools';
import { NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import { SourcingLookOnlyResult } from 'src/engine/core-modules/sourcing/sources/sourcing-page.type';
import {
  SourcingService,
  type RunSourcingQueryInput,
} from 'src/engine/core-modules/sourcing/sourcing.service';
import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const OpenPassedProfilesInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe('The project; defaults to the project open'),
  action: z
    .enum(['status', 'open', 'find_again'])
    .describe(
      'status: counts only, spends nothing. open: queue the passes whose profile was never opened. find_again: runs the Resdex searches that bring back passes whose link expired, or the CRM candidates in rowIds, and gives them fresh links; spends nothing and adds nobody.',
    ),
  rowIds: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      'Only these People-tab row IDs, whatever their verdict. find_again also takes CRM Candidate IDs of the project; status and open do not. Person IDs never work. Omit only when opening or inspecting every pass is intended.',
    ),
  naukriAccountId,
  paidOnly: z
    .boolean()
    .optional()
    .describe(
      "Only people whose profile was already opened with a credit and who still miss a phone or CV; nobody new is opened. With find_again: finds only those people. With open: reopens up to maxProfiles of them, even at the credit cap. Each reopen costs one Naukri CV view: only with the recruiter's agreement.",
    ),
  maxProfiles: z
    .number()
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe('With open and paidOnly: how many to reopen. Default 1.'),
  reopenMissingContacts: z
    .boolean()
    .optional()
    .describe(
      'With open: also reopen passes opened before that still miss a phone or CV. Each Resdex reopen counts against the credit cap.',
    ),
});

@Injectable()
export class OpenPassedProfilesTool implements Tool {
  description = `Open Naukri profiles in the recruiter's sandbox for you to work through with computer. Use action "open" with up to five selected People-tab row IDs from the same account per batch. Verify each candidate and use the Naukri skill to start the native downloads across those tabs. Save and verify each resume and its contacts before opening the next batch. A search with savePasses saves passing candidates to the CRM. With no naukriProfileCredits agreed on the brief, no Resdex profile is opened. To reopen only people already paid for, use paidOnly with the recruiter's approval. Naukri charges a CV view for each reopen.
Action "status" reports savedToCrm, withPhone, withEmail, withCv, withPhoneEmailAndCv, neverOpened, openedButMissingPhoneOrCv, needFreshSearch, opening, and resdexCreditsUsed against resdexCreditCap. Wait until opening is false before using computer to work through the open tabs. Use the Naukri skill's Download Resume flow and verify the CRM attachment before calling the profile complete.
Resdex links expire about 20 minutes after the search page was read. needFreshSearch counts the ones with an expired link. Action "find_again" gets them fresh links: it fills and runs the Resdex searches itself, one at a time, up to ${MAX_SEARCHES_PER_CALL} a call, so never run or write searches for known people with search_naukri_resdex. Pass the rowIds of everyone you will open next in one call. It returns found (open People-tab rows with action "open"; a CRM candidate comes with its profileUrl), notFound (sameName lists people of that name at another employer: verify before opening) and notSearched (call it again with those). An error says what stopped it: fix that, then call again with notSearched. Hiring profiles cost no credits.`;
  inputSchema = OpenPassedProfilesInputZodSchema;

  constructor(
    private readonly sourcingEnrichPassesService: SourcingEnrichPassesService,
    private readonly outreachTabService: OutreachTabService,
    private readonly sourcingService: SourcingService,
    private readonly naukriSource: NaukriSource,
  ) {}

  async execute(
    parameters: ToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolOutput> {
    const parsed = OpenPassedProfilesInputZodSchema.safeParse(parameters);
    const projectId = parsed.success
      ? isNonEmptyString(parsed.data.projectId)
        ? parsed.data.projectId.trim()
        : context.projectId
      : undefined;

    if (!parsed.success || !isNonEmptyString(projectId)) {
      return {
        success: false,
        message: 'Invalid open_passed_profiles input',
        error: parsed.success
          ? 'projectId is required outside a project'
          : parsed.error.message,
      };
    }

    const { workspaceId, threadId, workspaceMemberId, userId } = context;
    const {
      status,
      neverOpenedKeys,
      reopenKeys,
      needFreshRows,
      needFreshPaidRows,
    } = await this.sourcingEnrichPassesService.status(
      workspaceId,
      projectId,
      threadId,
      parsed.data.rowIds,
    );
    const isPaidOnly = parsed.data.paidOnly === true;

    const isFindAgain = parsed.data.action === 'find_again';

    if (parsed.data.rowIds && status.passes === 0 && !isFindAgain) {
      return {
        success: false,
        message:
          'None of the supplied IDs match a People-tab row. No profiles were queued.',
        error:
          'Use the People-tab row ID from read_project_people. For a CRM candidate, use action find_again, which returns its profileUrl.',
        result: { ...status, queued: 0 },
      };
    }

    if (isFindAgain) {
      const { rowIds } = parsed.data;
      const crmRows = rowIds
        ? (
            await this.outreachTabService.getRowsByIds({
              workspaceId,
              projectId,
              tab: 'people',
              ids: rowIds,
            })
          ).filter(({ source }) => source === 'crm')
        : [];
      const rows = [
        ...(isPaidOnly ? needFreshPaidRows : needFreshRows),
        ...crmRows,
      ];

      if (rowIds && rows.length === 0) {
        return {
          success: false,
          message: 'None of the supplied IDs need a search',
          error:
            'They are not in this project, or their link is still fresh. Use IDs from read_project_people; action "status" shows whether the link is fresh.',
        };
      }

      return this.findAgain(
        rows,
        { workspaceId, threadId, workspaceMemberId, userId, projectId },
        parsed.data.naukriAccountId,
      );
    }

    const paidLimit = parsed.data.maxProfiles ?? 1;
    const rowKeys = isPaidOnly ? [] : neverOpenedKeys;
    const refreshKeys = isPaidOnly
      ? reopenKeys.slice(0, paidLimit)
      : parsed.data.reopenMissingContacts === true
        ? reopenKeys
        : [];
    const queued =
      parsed.data.action === 'open' ? rowKeys.length + refreshKeys.length : 0;

    if (queued > 0) {
      await this.sourcingEnrichPassesService.enqueue({
        workspaceId,
        projectId,
        openNaukri: true,
        rowKeys,
        refreshKeys,
        ...(isPaidOnly && { paidLimit }),
        ...(threadId !== undefined && { threadId }),
        ...(workspaceMemberId !== undefined && { workspaceMemberId }),
        ...(userId !== undefined && { userId }),
      });
    }

    const creditsLeft = Math.max(
      0,
      status.resdexCreditCap - status.resdexCreditsUsed,
    );

    return {
      success: true,
      message: `${status.passes} passes: ${status.withPhone} with phone, ${status.withEmail} with email, ${status.withCv} with CV. ${queued} queued to open; ${status.resdexCreditsUsed} Resdex profile opens counted against the project cap of ${status.resdexCreditCap} (our count: it goes up on every open, reopens too, and does not show what Naukri charged).${status.needFreshSearch > 0 ? ` ${status.needFreshSearch} need a fresh link: use find_again.` : ''}`,
      result: { ...status, queued, creditsLeft },
    };
  }

  private async findAgain(
    people: (OutreachEphemeralPerson | OutreachTabRow)[],
    context: RunSourcingQueryInput['context'] & { projectId: string },
    accountId: string | undefined,
  ): Promise<ToolOutput> {
    const { workspaceId, projectId } = context;
    const [{ reader }] = buildNaukriSearchTools(this.naukriSource);
    const isCrm = (row: OutreachEphemeralPerson | OutreachTabRow) =>
      'source' in row && row.source === 'crm';

    const result = await runFindAgainSearches({
      people,
      search: async (resdex) => {
        let rows: OutreachRow[] | undefined;
        const looked = await this.sourcingService
          .runQuery({
            toolName: 'search_naukri_resdex',
            reader: {
              ...reader,
              // The result names people as text; the links need their rows
              fetchPage: (request) =>
                reader.fetchPage(request).catch((error: unknown) => {
                  if (error instanceof SourcingLookOnlyResult) {
                    rows = error.rows;
                  }

                  throw error;
                }),
            },
            query: {
              resdex: { ...resdex, countOnly: true },
              ...(accountId !== undefined && { naukriAccountId: accountId }),
            },
            context,
          })
          .catch((error: unknown) => ({
            error: error instanceof Error ? error.message : String(error),
          }));

        return rows === undefined
          ? {
              error: String(
                ('error' in looked && looked.error) ||
                  ('note' in looked && looked.note) ||
                  'The results could not be read.',
              ),
            }
          : {
              rows,
              matches:
                'matches' in looked && typeof looked.matches === 'number'
                  ? looked.matches
                  : null,
            };
      },
      // A fresh link on the tab row is what action "open" needs
      onFound: async (found) => {
        await this.outreachTabService.writeOtherFields({
          workspaceId,
          projectId,
          tab: 'people',
          valuesByRowId: new Map(
            found
              .filter(({ wanted }) => !isCrm(wanted))
              .map(({ wanted, row }) => [
                wanted.id,
                {
                  profileUrl: row.otherFields?.profileUrl,
                  profileLinkReadAt: new Date().toISOString(),
                  naukriAccountId: row.otherFields?.naukriAccountId,
                },
              ]),
          ),
        });
      },
    });

    const describe = (row: {
      name: string;
      title?: string;
      companyName?: string;
    }) =>
      [row.name, row.title, row.companyName]
        .filter(isNonEmptyString)
        .join(' | ');
    const { error, searchesRun } = result;

    return {
      success: error === undefined,
      message: `${result.found.length} of ${people.length} found again in ${searchesRun} search(es). Nobody was added and no credit was spent.${result.notSearched.length > 0 ? ` ${result.notSearched.length} not searched yet: call find_again again with the rowIds in notSearched.` : ''}`,
      result: {
        found: result.found.map(({ wanted, row }) => ({
          rowId: wanted.id,
          person: describe(row),
          ...(isCrm(wanted) && { profileUrl: row.otherFields?.profileUrl }),
        })),
        notFound: result.notFound.map(({ wanted, namesakes }) => ({
          rowId: wanted.id,
          person: describe(wanted),
          ...(namesakes.length > 0 && {
            sameName: namesakes.map((row) => ({
              person: describe(row),
              profileUrl: row.otherFields?.profileUrl,
            })),
          }),
        })),
        notSearched: result.notSearched.map(({ id }) => id),
        ...(result.cannotSearch.length > 0 && {
          noEmployerToSearchOn: result.cannotSearch.map(({ id }) => id),
        }),
        searchesRun,
      },
      ...(error !== undefined && { error }),
    };
  }
}
