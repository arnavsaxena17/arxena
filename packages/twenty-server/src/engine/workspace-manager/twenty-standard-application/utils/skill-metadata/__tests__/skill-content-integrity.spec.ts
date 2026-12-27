import { RECRUITER_AGENT_TOOL_NAMES } from 'src/engine/core-modules/tool-provider/constants/recruiter-agent-tool-names.const';
import { RUN_SUBAGENT_TOOL_NAME } from 'src/engine/metadata-modules/ai/ai-agent-execution/subagent-tools/run-subagent.tool';
import { PAUSING_TOOL_NAMES } from 'twenty-shared/ai';
import {
  ARXENA_INTERNAL_TOOL_NAMES,
  ARXENA_TOOL_CATALOG,
  UNLISTED_LIBRARY_TOOLS,
} from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-catalog.const';
import { SEARCH_EXA_APP_TOOL_NAME } from 'src/engine/core-modules/arxena-tools/constants/arxena-tool-names.const';
import {
  ALL_SEARCH_TOOLS_ENABLED,
  filterSearchSkillContent,
} from 'src/engine/core-modules/arxena-tools/utils/search-tools-config';
import { ACTION_TOOL_IDS } from 'src/engine/core-modules/tool-provider/constants/action-tool-label.constant';
import {
  getSkillContent,
  listPlaybookNames,
  listSkillNames,
} from 'src/engine/workspace-manager/twenty-standard-application/utils/skill-metadata/skill-library';

// Characters per token, same rule as the system prompt preview
const CHARACTERS_PER_TOKEN = 4;

// A ratchet, not a target: a skill is re-sent on every model step after it is
// loaded, so growing past its budget needs a deliberate change here.
const SKILL_TOKEN_BUDGETS: Record<string, number> = {
  // Raised from 16_500 for purpose sections (recruiting, sales), rubrics, query
  // planning, the large-list and escalation playbooks, Naukri and
  // inbound applicants. A route loads far less (see skill-library.spec.ts).
  // Raised to 22_500 for intent-glossary and source-profiles,
  // offset by dropping the placeholder source caps and generic requirement lists
  // Raised to 25_000 for industry-search, industry-labels (the LinkedIn
  // industry taxonomy, loaded on demand) and the job title search in people
  // Raised to 26_000 for the data-source question, the company x role
  // pilot and background run, and pair final states; raised to 26_200 for
  // company-first routing, the on/off source rule, the Indian title ladder and
  // the per-source filter table (which replaces invented filters); raised for
  // the coverage contract (exhaustive vs best effort, run cap, query frontier)
  // Lowered from 28_800 when get_scoring_plan and get_source_capabilities were
  // removed: their step-0 and match-the-words paragraphs went with them. Lowered
  // again when the for-recruiting, for-sales, playbook-shortfall, run-edge and
  // source-profiles sections were dropped, and to 17_000 when the per-source
  // `src-*` sections were folded away. Raised to 17_500 for the Person +
  // Candidate save rule (people save with upload_profiles_to_crm, never a Person
  // alone), offset by dropping the duplicated "never read rows into chat"
  // sentence and the repeated source-off line. Raised to 17_600 for the client
  // vs employer rule (a hire at a named client searches its peers, not its own
  // staff) and the headcount rule (N hires is a population, not a company
  // lookup), which the exec-search and volume batches both need. Raised to
  // 17_900 for the fitment stage ladder (a score is re-taken at profile, CV and
  // conversation, and can move either way), offset by folding the duplicated
  // "When to fetch" paragraph into step 3 of the scoring loop. Raised to 18_100
  // for the Delegate section: sourcing must run in a run_subagent, never in the
  // parent turn, and the parent needs the exact call shape (skillNames,
  // toolNames, maxSteps, and a task carrying the whole brief) to hand it over.
  // Offset by folding Results into the write contract, dropping the duplicated
  // "ask once" bullet and the plan-line bullet the core prompt already states.
  // Raised to 19_100 for the Naukri section (computer + save_naukri_profile).
  // Raised from 19_100 for the Resdex search form and collapsible sections
  // (Employment, Education, Diversity, Additional Details), the Hiring Naukri
  // Excel-download flow, and the Resdex query-design notes in sourcing-naukri.
  // Raised to 21_700 for the Boolean strings section in query-planning (quotes,
  // the four-block shape, NOT, and per-source operator syntax) and the matching
  // Resdex notes in sourcing-naukri; offset by folding the duplicate "Naukri
  // first" paragraph into the preference line.
  // Raised to 22_000 for the Resdex navigation notes (wait for /v3/search,
  // new-tab handling, regex-only eval, location chip check, skip MFA when
  // logged in, skip expand_job_title_keywords for industry queries, ledger
  // count note). Raised to 22_100 for the ARX::GET_STORAGE extension bridge
  // note in sourcing-naukri. Raised to 22_300 for the want: 160 paging note
  // and the Naukri snapshot -> profile re-score loop.
  // Lowered to 15_500 when the text split into a core plus one section per
  // source; a run loads the core, scoring and the sources it uses.
  sourcing: 15_500,
  outreach: 4_700,
  'workflow-building': 4_500,
  'ai-filter-enrich': 3_200,
  'dashboard-building': 3_000,
  'workspace-demo-seeding': 3_000,
  'data-manipulation': 3_000,
  'org-structure-insights': 3_000,
  'code-interpreter': 2_000,
  // Raised to 1_600 for the ARX::GET_STORAGE page-to-extension bridge section.
  // Raised for the sandbox-cannot-reach-localhost, silent-bridge and
  // no-resubmit notes; the skill is inlined whenever the computer tool is.
  // Raised to 1_950 for snapshot and run_steps: a form filled in a few calls
  // instead of dozens.
  computer: 1_950,
  setup: 800,
  'view-building': 1_500,
  'view-filters-and-sorts': 1_500,
  'spreadsheet-import': 1_500,
  pptx: 1_500,
  docx: 1_500,
  pdf: 1_000,
  'metadata-building': 1_000,
  xlsx: 1_000,
  'custom-objects-cleanup': 1_000,
  research: 600,
};

// A playbook is one short single-purpose instruction, so it needs no budget
// entry of its own: this is the default, and a longer one belongs in a core skill
// Raised from 1_500 for the shortlist section: the deliverable the recruiting
// flow exists to produce had no instructions at all, so the ranked-list read,
// the ranking rule and the client-send gate live here. Raised to 2_400 for the
// fitment-movement section: what to do when a re-score promotes, demotes or
// closes a candidate.
const PLAYBOOK_TOKEN_BUDGET = 2_600;

// The other half of the ratchet. A budget above a skill whose content has since
// been cut is dead slack that the next addition quietly consumes, so a skill we
// have tuned declares a floor; cutting below it means lowering the budget here.
// Start a new entry only when you have just measured the skill.
const SKILL_TOKEN_FLOORS: Record<string, number> = {
  sourcing: 4_000,
};

const budgetFor = (skillName: string): number | undefined =>
  SKILL_TOKEN_BUDGETS[skillName] ??
  (listPlaybookNames().includes(skillName) ? PLAYBOOK_TOKEN_BUDGET : undefined);

const loadAllSkills = (): Record<string, string> =>
  Object.fromEntries(
    listSkillNames().map((skillName) => [
      skillName,
      getSkillContent(skillName),
    ]),
  );

// Registered in ActionToolProvider's map or created by the core tool set
const OTHER_KNOWN_TOOLS = [
  // An action of the computer tool, not a tool of its own
  'run_steps',
  'extract_json_paths',
  'search_output',
  'learn_tools',
  'execute_tool',
  'load_skills',
  'ask_question',
  'get_tool_catalog',
  // Native tool handed to the model directly, not a registry entry: sourcing
  // delegates its whole funnel to it.
  RUN_SUBAGENT_TOOL_NAME,
  // Deprecated aliases of read_project_people. Unlisted from the catalog, but a
  // skill names them to say not to call them.
  'list_candidates_for_project',
  'get_candidates_by_project_id',
];

// Tools built per workspace by the CRUD, workflow, dashboard, view and metadata
// providers, so they are not in any static list
const GENERATED_TOOL_PATTERN =
  /^(find_many|find_one|create_one|create_many|update_one|update_many|delete_one|delete_many|destroy_one|restore_one|group_by)_|workflow|dashboard|logic_function|_view$|object_metadata/;

// Logic-function tools of installable apps (app_ + function name); a skill
// may name one, and it is catalogued only where the app is installed
const APP_TOOL_NAMES = [
  SEARCH_EXA_APP_TOOL_NAME,
  'app_plan_local_business_city_coverage',
  'app_fetch_and_upsert_local_businesses',
];

// Backticked names that look like tools but are not tool names
const NON_TOOL_NAMES: Record<string, string> = {
  linkedin_followers: 'a Bright Data field name',
  find_again: 'an open_passed_profiles action',
  linkedin_search: 'a candidate source value',
};

const TOOL_LIKE_NAME = /`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g;

// Only names that read like a tool call are checked
const TOOL_CALL_PREFIX =
  /^(app|ask|exa|search|find|get|list|upsert|run|apply|generate|fetch|linkedin|outreach|start|preview|cancel|inspect|import|check|google|visit|send|draft|resolve|activate)_/;

describe('standard skill content', () => {
  const skills = loadAllSkills();

  describe('tool references', () => {
    const knownTools = new Set<string>([
      ...ARXENA_TOOL_CATALOG.map((entry) => entry.name),
      ...ACTION_TOOL_IDS,
      ...OTHER_KNOWN_TOOLS,
      ...APP_TOOL_NAMES,
      ...RECRUITER_AGENT_TOOL_NAMES,
      // Hidden from the catalog; a skill may mention them to say not to call them
      ...ARXENA_INTERNAL_TOOL_NAMES,
      ...UNLISTED_LIBRARY_TOOLS,
    ]);

    it.each(Object.entries(skills))(
      'should only name tools that exist in %s',
      (_skillName, content) => {
        const unknownNames = [
          ...new Set(
            [...content.matchAll(TOOL_LIKE_NAME)].map((match) => match[1]),
          ),
        ].filter(
          (name) =>
            TOOL_CALL_PREFIX.test(name) &&
            !knownTools.has(name) &&
            !GENERATED_TOOL_PATTERN.test(name) &&
            !(name in NON_TOOL_NAMES),
        );

        expect(unknownNames).toEqual([]);
      },
    );

    // Pausing tools are handed to the model directly on every turn, so they are
    // not in the registry catalog: learn_tools answers notFound for them. A
    // skill that lists one teaches the model a call that always fails.
    it.each(Object.entries(skills))(
      'should not tell the model to learn a pausing tool in %s',
      (_skillName, content) => {
        const learnedNames = [
          ...content.matchAll(
            /learn_tools\((?:\[|\{[^}]*toolNames:\s*\[)([^\]]*)\]/g,
          ),
        ].flatMap((match) =>
          [
            ...match[1].matchAll(/"([a-z][a-z0-9_]*)"|'([a-z][a-z0-9_]*)'/g),
          ].map((nameMatch) => nameMatch[1] ?? nameMatch[2]),
        );

        expect(
          learnedNames.filter((name) => PAUSING_TOOL_NAMES.has(name)),
        ).toEqual([]);
      },
    );
  });

  describe('token budgets', () => {
    it('should have a budget for every skill', () => {
      expect(
        Object.keys(skills).filter(
          (skillName) => budgetFor(skillName) === undefined,
        ),
      ).toEqual([]);
      expect(
        Object.keys(SKILL_TOKEN_BUDGETS).filter(
          (skillName) => !(skillName in skills),
        ),
      ).toEqual([]);
    });

    it.each(Object.entries(skills))(
      'should keep %s within its token budget',
      (skillName, content) => {
        // Provider markers are stripped before the model reads a skill
        const tokens = Math.ceil(
          filterSearchSkillContent(content, ALL_SEARCH_TOOLS_ENABLED).length /
            CHARACTERS_PER_TOKEN,
        );

        expect(tokens).toBeLessThanOrEqual(budgetFor(skillName) ?? 0);
      },
    );

    // The budget used to be a ceiling only, and it was raised six times to make
    // room for new instructions with nothing ever removed. A floor makes the
    // other direction fail too: if a skill shrinks, lower its budget in the same
    // change, so the ratchet only turns one way — downwards.
    it.each(Object.entries(SKILL_TOKEN_FLOORS))(
      'should keep %s above its floor, and lower the budget when it shrinks',
      (skillName, floor) => {
        const content = skills[skillName];

        expect(content).toBeDefined();

        const tokens = Math.ceil((content ?? '').length / CHARACTERS_PER_TOKEN);

        expect(tokens).toBeGreaterThanOrEqual(floor);
      },
    );
  });

  // A Person saved without a Candidate has no candidate thread, so it cannot be
  // messaged or enrolled. Every skill that tells the model how to save people
  // must say so, and must name upload-profiles-to-crm as the way to do it.
  describe('person save rule', () => {
    it.each(['sourcing', 'outreach', 'data-manipulation', 'code-interpreter'])(
      'should save people as Person + Candidate in %s',
      (skillName) => {
        const content = skills[skillName];

        expect(content).toMatch(/upload[_-]profiles[_-]to[_-]crm/);
        expect(content).toMatch(/Person \+ Candidate|Person and the Candidate/);
      },
    );

    it('should not tell the model to save people with a company save tool', () => {
      expect(skills['sourcing']).not.toMatch(
        /save_companies_to_crm` with `target: "people"/,
      );
      expect(getSkillContent('sourcing')).not.toMatch(
        /save_companies_to_crm` with `target: "people"/,
      );
    });

    it('should name save_companies_to_crm as the company save tool', () => {
      expect(skills['sourcing']).toMatch(/save_companies_to_crm/);
      expect(getSkillContent('sourcing')).toMatch(/save_companies_to_crm/);
    });

    it('should not teach create_one_person as the way to write people', () => {
      for (const skillName of ['data-manipulation', 'code-interpreter']) {
        expect(skills[skillName]).not.toMatch(
          /learn_tools\(\[[^\]]*"create_one_person"/,
        );
      }
    });
  });
});
