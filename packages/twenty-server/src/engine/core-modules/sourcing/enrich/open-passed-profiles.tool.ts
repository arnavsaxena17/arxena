import { Injectable } from '@nestjs/common';

import { isNonEmptyString } from '@sniptt/guards';
import { z } from 'zod';

import { buildFindAgainSearches } from 'src/engine/core-modules/sourcing/enrich/build-find-again-searches.util';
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
      'status: counts only, spends nothing. open: queue the passes whose profile was never opened. find_again: Resdex searches that bring back the passes whose link expired; spends nothing.',
    ),
  rowIds: z
    .array(z.string())
    .min(1)
    .optional()
    .describe(
      'Only these People-tab row IDs, whatever their verdict. CRM Candidate and Person IDs do not select tab rows. Omit only when opening or inspecting every pass is intended.',
    ),
  peoplePerSearch: z
    .number()
    .int()
    .min(1)
    .max(15)
    .optional()
    .describe(
      'With find_again: people sharing one search. Default 8. Use 1 for the few still missing after the shared searches.',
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
  description = `Open the full Naukri profiles of candidates the judge passed, to get their phone, email and CV, and report who has them. A search opens nobody unless it was sent savePasses: use this to count contacts (action "status"), to open the people you chose (action "open", with rowIds, or every pass without them), or to fetch missing phones and CVs (reopenMissingContacts). With no naukriProfileCredits agreed on the brief, no Resdex profile is opened. To retry the phone or CV of people already paid for, without opening anyone new, use paidOnly; Naukri charges a CV view for each reopen too.
Returns counts of passes: savedToCrm, withPhone, withEmail, withCv, withPhoneEmailAndCv, neverOpened, openedButMissingPhoneOrCv, needFreshSearch, opening, and resdexCreditsUsed against resdexCreditCap (naukriProfileCredits on the brief). Opening runs in the background, about 12 seconds a profile: wait, then read status again. A queued or opened profile still needs verification. If the extension does not save its CV, use the Naukri skill's Download Resume flow on the existing tab and verify the CRM attachment before calling the profile complete.
Resdex links expire about 20 minutes after the search page was read. needFreshSearch counts the ones that need their Resdex search run again first; then open them. For those a rerun does not bring back, action "find_again" returns filled search forms (keywords, designation, experience) built from the saved profiles, without names: Resdex does not allow a search by name. Run each, read it with search_naukri_resdex, and the same name and employer is matched to the saved person. Hiring profiles cost no credits.`;
  inputSchema = OpenPassedProfilesInputZodSchema;

  constructor(
    private readonly sourcingEnrichPassesService: SourcingEnrichPassesService,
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

    if (parsed.data.rowIds && status.passes === 0) {
      return {
        success: false,
        message:
          'None of the supplied IDs match a People-tab row. No profiles were queued.',
        error:
          'Use the People-tab row ID from read_project_people. For a CRM-only candidate, use the single-profile recovery steps in the Naukri skill.',
        result: { ...status, queued: 0 },
      };
    }

    if (parsed.data.action === 'find_again') {
      const rows = isPaidOnly ? needFreshPaidRows : needFreshRows;
      const searches = buildFindAgainSearches(
        rows,
        parsed.data.peoplePerSearch ?? DEFAULT_PEOPLE_PER_SEARCH,
      );
      const covered = searches.reduce((sum, { people }) => sum + people, 0);

      return {
        success: true,
        message: `${rows.length} ${isPaidOnly ? 'already opened passes' : 'passes'} need a fresh link: ${searches.length} searches cover ${covered} of them.`,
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
