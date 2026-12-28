import { z } from 'zod';

export const FIND_PEOPLE_BY_COMPANY_MAX_COMPANIES = 50;
// Companies read from the project by the tool itself are not typed by the
// model, so the cap is about run length, not output size
export const FIND_PEOPLE_BY_COMPANY_MAX_PROJECT_COMPANIES = 500;

// Above this many companies a lookup pilots the first few before the rest:
// the user checks the role reading on ten rows, not on five
// hundred, and a wrong reading costs ten lookups instead of hundreds
export const FIND_PEOPLE_PILOT_THRESHOLD = 25;
export const FIND_PEOPLE_PILOT_SIZE = 10;

export const FindPeopleByCompanyInputZodSchema = z
  .object({
    companies: z
      .array(
        z.object({
          id: z
            .string()
            .optional()
            .describe(
              'Row id of this company on the Companies tab (from read_project_people). When set with projectId, the found people are linked to that row and its "People found" column is updated, including when nobody is found.',
            ),
          name: z
            .string()
            .min(1)
            .describe(
              'Company or brand as shown on the Companies tab, e.g. "Baskin Robbins India"',
            ),
          alternateNames: z
            .array(z.string())
            .optional()
            .describe(
              'Other names the company trades or is registered under: legal name, parent, brand, e.g. ["Graviss Foods"]. Used to match profiles; add them when the brand differs from the employer on LinkedIn.',
            ),
          domain: z
            .string()
            .optional()
            .describe(
              'The company\'s website host, e.g. "tatapower.com". Adds a search of its leadership page.',
            ),
          industry: z
            .string()
            .optional()
            .describe(
              "The company's industry, when known. With domain it tells namesakes apart (two companies called Plum).",
            ),
          employees: z
            .number()
            .int()
            .min(0)
            .optional()
            .describe('Employee count, when known.'),
        }),
      )
      .min(1)
      .max(FIND_PEOPLE_BY_COMPANY_MAX_COMPANIES)
      .optional()
      .describe(
        "Companies to look up, one entry each. Leave out and set fromProject to look up the project's own companies without typing them.",
      ),
    fromProject: z
      .boolean()
      .default(false)
      .describe(
        `Take the companies from the project's Companies tab (needs projectId, up to ${FIND_PEOPLE_BY_COMPANY_MAX_PROJECT_COMPANIES}) instead of listing them. Use this for "all companies in this project" / "the filtered ones": the tool reads the rows, skips those already Found, and runs them all in one call. Ignored when companies is given.`,
      ),
    onlyViewMatches: z
      .boolean()
      .default(false)
      .describe(
        "With fromProject: only the rows shown by the Companies tab's applied view (its filters and AI columns).",
      ),
    onlyFailed: z
      .boolean()
      .default(false)
      .describe(
        'With fromProject: only the rows whose "People found" is Lookup failed, to run again after a run that could not complete.',
      ),
    rerunFound: z
      .boolean()
      .default(false)
      .describe(
        'With fromProject: also look up rows already found, or already asked in these sources (paid again). Off by default.',
      ),
    roles: z
      .array(z.string())
      .min(1)
      .default(['CEO', 'Managing Director', 'Founder'])
      .describe(
        'Roles the user asked for, in their words (CEO, MD, managing director, founder, owner, CFO, ...). Each is classified by the job-title taxonomy service, which supplies the matching titles; when a company may call the job something else, pass that title too. Pass every role the user named. A grade word is not a role: "Customer Service Executive" is the customer service function at an individual-contributor grade, not a leadership role.',
      ),
    criteria: z
      .array(z.string().min(1).max(200))
      .max(4)
      .optional()
      .describe(
        'What the user said the person must have, one line each, in their words, e.g. "payments or lending platform experience". Read from the profile or the evidence: a person whose profile shows they have not done it is rejected; one the profile does not settle is kept and marked. Take these from the request and the brief; do not invent them.',
      ),
    location: z
      .string()
      .optional()
      .describe(
        'Where the people should be based: city, state/region, or country, e.g. "Mumbai", "Maharashtra", or "India".',
      ),
    sources: z
      .array(z.enum(['bright_data', 'google', 'harvest']))
      .min(1)
      .optional()
      .describe(
        'Which sources to ask in this call; each one named is asked, and no other. bright_data = Bright Data people database, google = Google search, the pages it returns and the leadership page, harvest = Harvest Sales Navigator lead search (paid, $0.004 a record). Left out, one source the user picked is asked. Read what comes back before paying for another.',
      ),
    queries: z
      .array(
        z.object({
          source: z.enum(['google', 'bright_data', 'harvest']),
          query: z
            .string()
            .min(1)
            .max(500)
            .describe(
              'The query to send as written. For google and bright_data this may be a plain string or a boolean with quotes, AND, OR, NOT and brackets; for harvest it is the Sales Navigator keyword/boolean field.',
            ),
          company: z
            .string()
            .optional()
            .describe(
              'Which company in this call the query is for, by name. Defaults to the only company, or the first one when several were passed.',
            ),
          role: z
            .string()
            .optional()
            .describe(
              'The role the query is looking for, so results are attributed to it instead of the first role.',
            ),
        }),
      )
      .max(12)
      .optional()
      .describe(
        'Extra queries to send verbatim, on top of the generated ones. Use when you know a query the generators would not build: a specific boolean, a name plus company, a site restriction. Each runs once, tagged in the trace as direct:<source>, and its rows join the same checks as every other candidate.',
      ),
    projectId: z
      .string()
      .optional()
      .describe(
        'Outreach project id. When set, verified people are written to its People tab.',
      ),
    maxBudgetUsd: z
      .number()
      .min(0.005)
      .max(1)
      .optional()
      .describe(
        "Spend cap for one company x role pair in USD, across every source. Defaults to the brief's capsUsd.perPair, else 0.10. A company that reaches it ends as none_found with reason budget.",
      ),
    minConfidence: z
      .enum(['high', 'medium', 'low'])
      .optional()
      .describe(
        "The confidence a person needs for the pair to count as found; below it the pair is ambiguous. Defaults to the brief's threshold, else medium.",
      ),
    pilotSize: z
      .number()
      .int()
      .min(1)
      .max(FIND_PEOPLE_BY_COMPANY_MAX_COMPANIES)
      .optional()
      .describe(
        `Look up only this many companies now and return, so the user can check the role reading before the rest run. Defaults to ${FIND_PEOPLE_PILOT_SIZE} on the first lookup of a project when the resolved list is over ${FIND_PEOPLE_PILOT_THRESHOLD} companies; pass skipPilot to run the whole list at once.`,
      ),
    skipPilot: z
      .boolean()
      .default(false)
      .describe(
        `Run every company at once even when the resolved list is over ${FIND_PEOPLE_PILOT_THRESHOLD}; say why in one line when you use it.`,
      ),
    target: z
      .number()
      .int()
      .min(1)
      .max(FIND_PEOPLE_BY_COMPANY_MAX_PROJECT_COMPANIES)
      .optional()
      .describe(
        'How many people the user asked for. With best_effort coverage it bounds the run: only about target x 2 companies (at least target + 5) are looked up, so a "top 10" request cannot fan out to a whole industry list. Ignored when companies is passed, and never a substitute for the run cap.',
      ),
    waitSeconds: z
      .number()
      .int()
      .min(0)
      .max(300)
      .default(150)
      .describe(
        'More companies than one batch start a background run; the call waits this long for it, then returns its runId and progress.',
      ),
    runId: z
      .string()
      .optional()
      .describe(
        'A background run from an earlier call: returns its progress (waiting up to waitSeconds) instead of starting a lookup. Ignores the other inputs.',
      ),
    cancel: z
      .boolean()
      .default(false)
      .describe(
        'With runId: stop the run. Companies already looked up keep their results.',
      ),
  })
  // An unknown key is a mistake, not a detail to drop: a `target` or an
  // `industries` that silently vanishes makes the model believe it bounded a
  // run that then spends on every row. Fail loudly instead.
  .strict();

export type FindPeopleByCompanyInput = z.infer<
  typeof FindPeopleByCompanyInputZodSchema
>;
