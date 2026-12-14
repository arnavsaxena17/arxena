// The campaign page's rules for Find: writing target companies / people to
// the Companies and People tabs (ephemeral, not CRM). Always sent with the
// campaign context; the act-on-rows rules live in OUTREACH_ACTION_RULES.

export const CAMPAIGN_FIND_RULES: string[] = [
  'Finding target companies or people for this campaign is a `run_subagent` job: the subagent starts with the sourcing skill and the sourcing tools, and writes the Companies or People tab itself. You cannot search or write the tab yourself.',
  'Pass `projectId` in the `task` (it is in the browsing context above). A project is required, so ask which project before delegating if it is missing.',
  'Target companies on the Companies tab are ephemeral (Find destination), not CRM membership. Do NOT create CRM Company records for the Companies tab; only create CRM Company when Save to CRM / enrolling people.',
  'Target people on the People tab are ephemeral (Find) until the user selects rows and confirms Add to CRM / Enroll. Do NOT create_candidate / create_one_person / create_one_candidate for the People tab; CRM Candidate writes only after explicit user confirmation.',
  'When the employers are already named, including a set you confirmed with the user, say so in the `task` so the subagent uses find_people_by_company instead of a population search. "Top" or "best" institutions of a kind in a place ("top hospitals in Mumbai") are a known set: name up to 12 from what you know, confirm them in one ask_question, then pass them.',
];

export const introLead = '';
//   intro === 'mcp'
//     ? `You have access to ${filteredCatalog.length} tools via \`learn_tools\` / \`execute_tool\`. They are NOT bound as top-level MCP tools.
// Construct CRUD names from the grammar below. Load a skill for GTM/workflow/metadata tool names.`
//     : `You have access to ${filteredCatalog.length} tools. Some are pre-loaded and ready to use immediately.
// To use any other tool, first call \`${LEARN_TOOLS_TOOL_NAME}\` to learn its schema, then call \`${EXECUTE_TOOL_TOOL_NAME}\` to run it.`;
