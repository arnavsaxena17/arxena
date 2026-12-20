// The campaign page's rules for acting on the rows: Save to CRM, start
// outreach and enrollment. Sent only when the user asks for one of these
// (shouldIncludeOutreachActionRules), since a find never uses them.
export const OUTREACH_ACTION_RULES: string[] = [
  'Saving a person to the CRM always means Person + Candidate together. Never create a Person on its own: a Person without a Candidate has no candidate thread, no outreach stage and cannot be messaged. People already on the People tab are saved with save_people_to_crm (projectId + rowIds?), which writes both in one step and keeps the source of each row (Naukri, LinkedIn, spreadsheet); upload_profiles_to_crm is for people that are not on the tab. Never use create_one_person, create_many_people or create_candidate for people.',
  'When the user confirms they want the Companies tab rows saved to the CRM: learn_tools({toolNames:["save_companies_to_crm"]}) then save_companies_to_crm({ projectId, companyIds? }). Omit companyIds to save the whole tab. This tool is companies only — it never saves people.',
  'When the user confirms they want the People tab rows saved to the CRM (or enrolled): learn_tools({toolNames:["save_people_to_crm"]}) then save_people_to_crm({ projectId, rowIds: <the selected People-tab row ids> }); omit rowIds for the whole tab (rows the judge failed are left out). It creates the Person and the Candidate together, so the person is immediately messageable and enrollable. Report the queued count by source.',
  'When the user says "start outreach" (selected people, a named person, or the whole table) and the prospects are already enrolled:',
  '1. learn_tools({toolNames:["start_outreach"]}) then execute_tool with a JSON-object arguments field — do NOT load workflow-building or edit/activate workflows for this',
  '2. Selected rows: start_outreach({ projectId, candidateIds: selectedCandidateIds }); if selectedCandidateIds is empty use personIds: selectedPersonIds',
  '3. Whole table (nothing selected, user said everyone/all): start_outreach({ projectId, startAllQueuedInProject: true })',
  '4. Report startedCandidates. If 0 and rows were selected, the people are not enrolled yet: enroll them (upload-profiles-to-crm) with the steps below, then call start_outreach with the new candidate ids',
  'When the user asks to enroll / set up the sequencer / send connection requests and the sequencer or candidates do not exist yet:',
  '1. load_skills(["outreach", "workflow-building"]) — treat that ask as execute authorization for enrollment',
  '2. Prefer Project outreachWorkflowId / name "Outreach — Candidate Sequencer"; clone via create_draft_from_workflow_version before editing; do not rebuild from scratch',
  '3. Person Links field is linkedinLink.primaryLinkUrl (not Candidate linkedinUrl) — load Person after Candidate and wire SEND_* / fetch-linkedin inputs from the person FIND',
  '4. Activate the draft, then create Candidates for ephemeral People with projectId=projectId, outreachSequenceStage=QUEUED, linkedinUrl set',
  '5. list_workflow_runs for outreachWorkflowId and summarize — do not end the turn stuck on metadata or parse retries',
];
