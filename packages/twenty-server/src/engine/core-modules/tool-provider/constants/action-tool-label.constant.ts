import { msg } from '@lingui/core/macro';

import { type ActionToolLabel } from 'src/engine/core-modules/tool-provider/types/action-tool-label.type';
import { i18nLabel } from 'src/engine/workspace-manager/twenty-standard-application/utils/i18n-label.util';

export const ACTION_TOOL_IDS = [
  'http_request',
  'send_email',
  'draft_email',
  'create_calendar_event',
  'search_help_center',
  'code_interpreter',
  'computer',
  'request_credential',
  'list_credentials',
  'delete_credential',
  'start_naukri_mfa_login',
  'check_naukri_mfa_login',
  'send_files',
  'navigate_app',
  'highlight_org_chart',
  'inspect_outreach_spreadsheet',
  'import_outreach_spreadsheet',
  'save_companies_to_crm',
  'save_people_to_crm',
  'start_outreach',
  'read_project_people',
  'read_project_companies',
  'find_people_by_company',
  'search_naukri_resdex',
  'read_naukri_applicants',
  'search_bright_data_people',
  'search_bright_data_companies',
  'lookup_bright_data',
  'search_google_list',
  'search_web_list',
  'open_passed_profiles',
  'rejudge_project_people',
  'merge_project_people',
  'map_target_seats',
  'fetch_linkedin_profiles',
  'save_naukri_profile',
  'get_project_costs',
  'get_sourcing_ledger',
  'preview_sample_message_column',
  'preview_ai_column',
  'run_ai_column',
  'get_ai_column_run_status',
  'cancel_ai_column_run',
  'remove_ai_column',
  'generate_table_view',
  'apply_table_view',
] as const;

export type ActionToolId = (typeof ACTION_TOOL_IDS)[number];

export const ACTION_TOOL_LABELS: Record<ActionToolId, ActionToolLabel> = {
  http_request: {
    label: i18nLabel(msg`HTTP Request`),
  },
  send_email: {
    label: i18nLabel(msg`Send Email`),
  },
  draft_email: {
    label: i18nLabel(msg`Draft Email`),
  },
  create_calendar_event: {
    label: i18nLabel(msg`Create Calendar Event`),
  },
  search_help_center: {
    label: i18nLabel(msg`Search Help Center`),
  },
  code_interpreter: {
    label: i18nLabel(msg`Code Interpreter`),
  },
  computer: {
    label: i18nLabel(msg`Computer`),
  },
  request_credential: {
    label: i18nLabel(msg`Request Credential`),
  },
  list_credentials: {
    label: i18nLabel(msg`List Credentials`),
  },
  delete_credential: {
    label: i18nLabel(msg`Delete Credential`),
  },
  start_naukri_mfa_login: {
    label: i18nLabel(msg`Start Naukri MFA Login`),
  },
  check_naukri_mfa_login: {
    label: i18nLabel(msg`Check Naukri MFA Login`),
  },
  send_files: {
    label: i18nLabel(msg`Send Files`),
  },
  navigate_app: {
    label: i18nLabel(msg`Navigate App`),
  },
  highlight_org_chart: {
    label: i18nLabel(msg`Highlight Org Chart`),
  },
  inspect_outreach_spreadsheet: {
    label: i18nLabel(msg`Inspect Outreach Spreadsheet`),
  },
  import_outreach_spreadsheet: {
    label: i18nLabel(msg`Import Outreach Spreadsheet`),
  },
  save_companies_to_crm: {
    label: i18nLabel(msg`Save companies to CRM`),
  },
  save_people_to_crm: {
    label: i18nLabel(msg`Save people to CRM`),
  },
  start_outreach: {
    label: i18nLabel(msg`Start Outreach`),
  },
  find_people_by_company: {
    label: i18nLabel(msg`Find People By Company`),
  },
  search_naukri_resdex: {
    label: i18nLabel(msg`Search Naukri Resdex`),
  },
  read_naukri_applicants: {
    label: i18nLabel(msg`Read Naukri Applicants`),
  },
  search_bright_data_people: {
    label: i18nLabel(msg`Search Bright Data People`),
  },
  search_bright_data_companies: {
    label: i18nLabel(msg`Search Bright Data Companies`),
  },
  lookup_bright_data: {
    label: i18nLabel(msg`Look Up in Bright Data`),
  },
  search_google_list: {
    label: i18nLabel(msg`Search Google`),
  },
  search_web_list: {
    label: i18nLabel(msg`Search the Web`),
  },
  map_target_seats: {
    label: i18nLabel(msg`Map Target Seats`),
  },
  rejudge_project_people: {
    label: i18nLabel(msg`Rejudge Project People`),
  },
  merge_project_people: {
    label: i18nLabel(msg`Merge Project People`),
  },
  open_passed_profiles: {
    label: i18nLabel(msg`Open Passed Profiles`),
  },
  read_project_people: {
    label: i18nLabel(msg`Read Project People`),
  },
  read_project_companies: {
    label: i18nLabel(msg`Read Project Companies`),
  },
  preview_sample_message_column: {
    label: i18nLabel(msg`Preview Sample Message Column`),
  },
  get_project_costs: {
    label: i18nLabel(msg`Get Project Costs`),
  },
  get_sourcing_ledger: {
    label: i18nLabel(msg`Get Sourcing Ledger`),
  },
  fetch_linkedin_profiles: {
    label: i18nLabel(msg`Fetch LinkedIn Profiles`),
  },
  save_naukri_profile: {
    label: i18nLabel(msg`Save Naukri Profile`),
  },
  preview_ai_column: {
    label: i18nLabel(msg`Preview AI Column`),
  },
  run_ai_column: {
    label: i18nLabel(msg`Run AI Column`),
  },
  get_ai_column_run_status: {
    label: i18nLabel(msg`Get AI Column Run Status`),
  },
  cancel_ai_column_run: {
    label: i18nLabel(msg`Cancel AI Column Run`),
  },
  remove_ai_column: {
    label: i18nLabel(msg`Remove AI Column`),
  },
  generate_table_view: {
    label: i18nLabel(msg`Generate Table Filter and Sort`),
  },
  apply_table_view: {
    label: i18nLabel(msg`Apply Table Filter and Sort`),
  },
};
