import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { buildFindAgainSearches } from 'src/engine/core-modules/sourcing/enrich/build-find-again-searches.util';
import { OutreachTabService } from 'src/engine/core-modules/outreach-command/services/outreach-tab.service';
import { SourcingEnrichPassesService } from 'src/engine/core-modules/sourcing/enrich/sourcing-enrich-passes.service';
import { type ToolExecutionContext } from 'src/engine/core-modules/tool/types/tool-execution-context.type';
import { type ToolInput } from 'src/engine/core-modules/tool/types/tool-input.type';
import { type ToolOutput } from 'src/engine/core-modules/tool/types/tool-output.type';
import { type Tool } from 'src/engine/core-modules/tool/types/tool.type';

const DEFAULT_PEOPLE_PER_SEARCH = 8;
const MAX_SEARCHES_RETURNED = 20;

const OpenPassedProfilesInputZodSchema = z.object({
  projectId: z
    .string()
    .optional()
    .describe('The project; defaults to the project open'),
  action: z
    .enum(['status', 'open', 'find_again'])
    .describe(
      'status: counts only, spends nothing. open: queue the passes whose profile was never opened. find_again: the exact Resdex searches that bring back passes whose link expired, or the CRM candidates in rowIds; spends nothing.',
    ),
  rowIds: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      'Only these People-tab row IDs, whatever their verdict. find_again also takes CRM Candidate IDs of the project; status and open do not. Person IDs never work. Omit only when opening or inspecting every pass is intended.',
    ),
  peoplePerSearch: z
    .number()
    .int()
    .min(1)
    .max(15)
    .optional()
    .describe(
      'With find_again: people sharing one search. Default 8, or 1 for up to 8 chosen rowIds. Use 1 for the few still missing after the shared searches.',
    ),
  paidOnly: z
    .boolean()
    .optional()
    .describe(
      "Only people whose profile was already opened with a credit and who still miss a phone or CV; nobody new is opened. With find_again: searches for those people. With open: reopens up to maxProfiles of them, even at the credit cap. Each reopen costs one Naukri CV view: only with the recruiter's agreement.",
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
Resdex links expire about 20 minutes after the search page was read. needFreshSearch counts the ones that need their Resdex search run again first; then open them. For those a rerun does not bring back, action "find_again" returns filled search forms (keywords, designation, experience, activeIn) built from the saved profiles, without names: Resdex does not allow a search by name. Send those fields as they are. For a few chosen people, CRM candidates included, pass their rowIds, run each search with countOnly: true and pick the person from the people it lists, so nobody else is added; not listed: send each ifNotFound as keywords, without the designation. For many, read each with search_naukri_resdex and countOnly: false, and the same name and employer is matched to the saved person. Hiring profiles cost no credits.`;
  inputSchema = OpenPassedProfilesInputZodSchema;

  constructor(
    private readonly sourcingEnrichPassesService: SourcingEnrichPassesService,
    private readonly outreachTabService: OutreachTabService,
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
          'Use the People-tab row ID from read_project_people. For a CRM candidate, use action find_again and open the profile from its search.',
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

      const searches = buildFindAgainSearches(
        rows,
        parsed.data.peoplePerSearch ??
          (rowIds && rowIds.length <= DEFAULT_PEOPLE_PER_SEARCH
            ? 1
            : DEFAULT_PEOPLE_PER_SEARCH),
      );
      const covered = searches.reduce((sum, { people }) => sum + people, 0);

      return {
        success: true,
        message: `${rows.length} ${isPaidOnly ? 'already opened people' : 'people'} need a fresh link: ${searches.length} searches cover ${covered} of them.`,
        result: {
          needFreshSearch: rows.length,
          searchesTotal: searches.length,
          searches: searches.slice(0, MAX_SEARCHES_RETURNED),
        },
      };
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
      message: `${status.passes} passes: ${status.withPhone} with phone, ${status.withEmail} with email, ${status.withCv} with CV. ${queued} queued to open; ${status.resdexCreditsUsed} Resdex profile opens counted against the project cap of ${status.resdexCreditCap} (our count: it goes up on every open, reopens too, and does not show what Naukri charged).${status.needFreshSearch > 0 ? ` ${status.needFreshSearch} need their Resdex search run again for a fresh link.` : ''}`,
      result: { ...status, queued, creditsLeft },
    };
  }
}
