export enum ToolCategory {
  DATABASE_CRUD = 'DATABASE_CRUD',
  ACTION = 'ACTION',
  WORKFLOW = 'WORKFLOW',
  METADATA = 'METADATA',
  VIEW = 'VIEW',
  DASHBOARD = 'DASHBOARD',
  NAVIGATION_MENU_ITEM = 'NAVIGATION_MENU_ITEM',
  WEBHOOK = 'WEBHOOK',
  LOGIC_FUNCTION = 'LOGIC_FUNCTION',
  // Arxena built-in GTM tools (prospecting, org charts, enrichment, outreach)
  ARXENA = 'ARXENA',
  // Tools from workspace-registered remote MCP servers
  EXTERNAL_MCP = 'EXTERNAL_MCP',
  // Recruiter agent: project focus, candidate chat stages, awaiting-human answers
  RECRUITER = 'RECRUITER',
  // Client agent: project progress, shared shortlists, client feedback
  CLIENT = 'CLIENT',
}
