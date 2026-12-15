import { templatesState } from '../states/templatesState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

// Mirrors the live approved templates in the server registry
// (whatsapp-template.registry.ts). A template that is not in Meta cannot be
// sent, so only these are offered in the drawer.
export type SupportedTemplateName =
  | 'application03_any_source_passive_chat_any'
  | 'application_any_source_passive_chat_any_company'
  | 'application03_chat_tomorrow'
  | 'application03_linkedin_chat_tomorrow'
  | 'application03_naukri_passive_chat_tomorrow'
  | 'startchat'
  | 'generic_all_fields'
  | 'share_video_interview_link_without_button'
  | 'share_video_interview_link_direct'
  | 'walkin_meeting_scheduling'
  | 'in_person_meeting_scheduling'
  | 'client_interview_scheduling'
  | 'follow_up_interview_scheduling'
  | 'check_interest'
  | 'check_interest_in_role'
  | 'check_timeframe'
  | 'ask_references'
  | 'ask_references_interested_candidate'
  | 'thank_candidate_application';

export const SUPPORTED_TEMPLATES: SupportedTemplateName[] = [
  'application03_any_source_passive_chat_any',
  'application_any_source_passive_chat_any_company',
  'application03_chat_tomorrow',
  'application03_linkedin_chat_tomorrow',
  'application03_naukri_passive_chat_tomorrow',
  'startchat',
  'generic_all_fields',
  'share_video_interview_link_without_button',
  'share_video_interview_link_direct',
  'walkin_meeting_scheduling',
  'in_person_meeting_scheduling',
  'client_interview_scheduling',
  'follow_up_interview_scheduling',
  'check_interest',
  'check_interest_in_role',
  'check_timeframe',
  'ask_references',
  'ask_references_interested_candidate',
  'thank_candidate_application',
];

export const TEMPLATE_DISPLAY_NAMES: Record<SupportedTemplateName, string> = {
  application03_any_source_passive_chat_any: 'Application Message (Any Source)',
  application_any_source_passive_chat_any_company:
    'Application Message (Company)',
  application03_chat_tomorrow: 'Application Message (Tomorrow)',
  application03_linkedin_chat_tomorrow: 'Application Message (LinkedIn)',
  application03_naukri_passive_chat_tomorrow: 'Application Message (Naukri)',
  startchat: 'Start Chat',
  generic_all_fields: 'Generic Message (All Fields)',
  share_video_interview_link_without_button: 'Video Interview Link',
  share_video_interview_link_direct: 'Direct Video Interview Link',
  walkin_meeting_scheduling: 'Walk-in Meeting Scheduling',
  in_person_meeting_scheduling: 'In-person Meeting Scheduling',
  client_interview_scheduling: 'Client Interview Scheduling',
  follow_up_interview_scheduling: 'Interview Follow-up',
  check_interest: 'Check Interest',
  check_interest_in_role: 'Check Interest in Role',
  check_timeframe: 'Check Timeframe',
  ask_references: 'Ask for References',
  ask_references_interested_candidate: 'Ask for References (Interested)',
  thank_candidate_application: 'Thank Candidate Application',
};

export const useTemplates = () => {
  const templates = useAtomStateValue(templatesState);

  return {
    templates: templates.templates.filter(
      (template): template is SupportedTemplateName =>
        SUPPORTED_TEMPLATES.includes(template as SupportedTemplateName),
    ),
    templatePreviews: Object.fromEntries(
      Object.entries(templates.templatePreviews).filter(([key]) =>
        SUPPORTED_TEMPLATES.includes(key as SupportedTemplateName),
      ),
    ),
    isLoading: templates.isLoading,
    error: templates.error,
    isValidTemplate: (
      templateName: string,
    ): templateName is SupportedTemplateName =>
      SUPPORTED_TEMPLATES.includes(templateName as SupportedTemplateName),
    getDisplayName: (templateName: SupportedTemplateName) =>
      TEMPLATE_DISPLAY_NAMES[templateName] || templateName,
  };
};
