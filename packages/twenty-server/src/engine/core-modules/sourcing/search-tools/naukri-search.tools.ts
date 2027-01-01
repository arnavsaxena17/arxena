import { z } from 'zod';

import { type NativeSearchTool } from 'src/engine/core-modules/sourcing/search-tools/native-search-tool.type';
import { SEARCH_RUN_FIELDS } from 'src/engine/core-modules/sourcing/search-tools/run-search-tool.util';
import { type NaukriSource } from 'src/engine/core-modules/sourcing/sources/naukri.source';
import {
  describeResdexSearch,
  resdexSearchRefusal,
  ResdexSearchZodSchema,
  type ResdexSearch,
} from 'src/engine/core-modules/sourcing/sources/utils/resdex-search.util';

// Naukri always reads 160 rows a page, so it takes no want
const { want: _want, ...NAUKRI_RUN_FIELDS } = SEARCH_RUN_FIELDS;

const openTab = z.string().optional();
export const naukriAccountId = z
  .string()
  .uuid()
  .optional()
  .describe(
    "Which of the member's Naukri accounts to search with, when several are stored: its credentialId from list_credentials. Default: the account this chat uses. A resumed query keeps its account.",
  );

export const NaukriResdexInputZodSchema = z.strictObject({
  ...ResdexSearchZodSchema.shape,
  naukriAccountId,
  openTab: openTab.describe(
    'Only to read a search already open in the computer browser when several Naukri tabs are open: part of its URL, such as its sid.',
  ),
  ...NAUKRI_RUN_FIELDS,
});

export const NaukriApplicantsInputZodSchema = z.strictObject({
  naukriAccountId,
  folder: z
    .enum(['apply_inbox', 'others'])
    .optional()
    .describe(
      'apply_inbox (default): the applicants, with phone and email. others: the applies Naukri kept out of the inbox because they miss the job filters; no phone or email until unlocked on Naukri.',
    ),
  openTab: openTab.describe(
    "Part of the applies list's URL, when several Naukri tabs are open",
  ),
  ...NAUKRI_RUN_FIELDS,
});

export const buildNaukriSearchTools = (
  naukriSource: NaukriSource,
): NativeSearchTool[] => {
  const isConfigured = () => naukriSource.isConfigured();
  const shared = {
    sourceKey: 'naukri',
    entity: 'people' as const,
    readsOpenPage: true,
    // Reading a result page again costs nothing
    retryDroppedConnection: true,
    fetchPage: naukriSource.fetchPage.bind(naukriSource),
  };

  return [
    {
      name: 'search_naukri_resdex',
      description:
        "Read the naukri section of the sourcing skill before your first call. Fill the Resdex search form in the recruiter's logged-in Naukri, run it and read the result, 160 people a page. With no search fields it reads the Resdex search already open in the computer browser. Free; writes everyone on the page to the People tab and returns counts, never rows. To bring back people already on the tab or in the CRM, for a CV, contacts or a fresh link, do not use this tool: open_passed_profiles find_again runs those searches itself. countOnly: true shows who a new search matches and adds nobody. Log in first.",
      inputSchema: NaukriResdexInputZodSchema,
      reader: {
        ...shared,
        variant: 'resdex',
        refuseQuery: ({ resdex }, spec) =>
          resdex === undefined ? null : resdexSearchRefusal(resdex, spec),
        describeQuery: ({ resdex }) =>
          resdex === undefined
            ? undefined
            : `[${describeResdexSearch(resdex)}]`,
      },
      buildQuery: ({ openTab: url, naukriAccountId: accountId, ...search }) => {
        const hasSearch = Object.keys(search).length > 0;

        // A resumed subagent repeats its old searches, so leaving it out must
        // not mean saving a whole page of people nobody asked for
        if (hasSearch && url === undefined && search.countOnly === undefined) {
          return {
            refusal:
              'Set countOnly. true to see how many match and who they are: nobody is saved. false only to source new people: everyone on the page is judged and added to the project. For people already found, use open_passed_profiles find_again instead.',
          };
        }

        return hasSearch && url !== undefined
          ? {
              refusal:
                'openTab reads a search already open; the other fields run a new one. Send one or the other.',
            }
          : {
              query: {
                ...(hasSearch && { resdex: search as ResdexSearch }),
                ...(url !== undefined && { url: url as string }),
                ...(accountId !== undefined && {
                  naukriAccountId: accountId as string,
                }),
              },
            };
      },
      isConfigured,
    },
    {
      name: 'read_naukri_applicants',
      description:
        'Read the naukri section of the sourcing skill before your first call. Read every applicant of the job whose applies list is open on hiring.naukri.com in the computer browser, with contacts and screening answers. Free; writes the People tab and returns counts, never rows. Log in first.',
      inputSchema: NaukriApplicantsInputZodSchema,
      reader: { ...shared, variant: 'hiring' },
      buildQuery: ({ folder, openTab: url, naukriAccountId: accountId }) => ({
        query: {
          ...(folder !== undefined && { folder: folder as string }),
          ...(url !== undefined && { url: url as string }),
          ...(accountId !== undefined && {
            naukriAccountId: accountId as string,
          }),
        },
      }),
      isConfigured,
    },
  ];
};
