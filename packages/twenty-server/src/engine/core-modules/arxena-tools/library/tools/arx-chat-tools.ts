import {
  ATTACH_FILE_TO_PROJECT_INPUT_DESCRIPTOR,
  FETCH_LINKEDIN_MESSAGES_INPUT_DESCRIPTOR,
  GET_ALL_MESSAGES_BY_CANDIDATE_ID_INPUT_DESCRIPTOR,
  LIST_WHATSAPP_TEMPLATES_INPUT_DESCRIPTOR,
  SELECT_WHATSAPP_TEMPLATE_INPUT_DESCRIPTOR,
  SEND_BULK_CHATS_BY_CANDIDATE_IDS_INPUT_DESCRIPTOR,
  SEND_CHAT_INPUT_DESCRIPTOR,
  SEND_WHATSAPP_FILE_INPUT_DESCRIPTOR,
  SHARE_JD_TO_CANDIDATE_INPUT_DESCRIPTOR,
  UPLOAD_JD_INPUT_DESCRIPTOR,
  VISIT_LINKEDIN_PROFILE_INPUT_DESCRIPTOR,
} from '../utils/McpToolSchemas';

import { callRestAPI } from '../api/rest-client';
import { McpTool } from '../types/tool-types';
import { descriptorToInputSchema } from '../utils/input-schema';

export const arxChatTools: McpTool[] = [
  {
    definition: {
      name: 'send_chat',
      description:
        'Send a chat message to a candidate (e.g. via WhatsApp). Pass candidate/candidateId and message content.',
      inputSchema: descriptorToInputSchema(SEND_CHAT_INPUT_DESCRIPTOR),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'send-chat',
        body,
      );
    },
  },

  {
    definition: {
      name: 'get_all_messages_by_candidate_id',
      description:
        'Retrieve full chat history for a candidate by their candidate ID.',
      inputSchema: descriptorToInputSchema(
        GET_ALL_MESSAGES_BY_CANDIDATE_ID_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'get-all-messages-by-candidate-id',
        body,
      );
    },
  },

  {
    definition: {
      name: 'fetch_linkedin_messages',
      description:
        'Fetch LinkedIn chat messages for a person by linkedinUrl / linkedinProfileId / candidateId via Unipile. One call resolves profile → attendee chats → messages. Pass linkedinApi=sales_navigator for Sales Navigator inbox history.',
      inputSchema: descriptorToInputSchema(
        FETCH_LINKEDIN_MESSAGES_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'outreach-command',
        'fetch-linkedin-messages',
        body,
      );
    },
  },

  {
    definition: {
      name: 'visit_linkedin_profile',
      description:
        'Visit a LinkedIn profile via Unipile so the viewee is notified (profile view). Pass linkedinUrl / linkedinProfileId / candidateId. Lightweight — does not return full profile sections; use linkedin_unipile_get_profile for enrichment.',
      inputSchema: descriptorToInputSchema(
        VISIT_LINKEDIN_PROFILE_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'outreach-command',
        'visit-linkedin-profile',
        body,
      );
    },
  },

  {
    definition: {
      name: 'share_jd_to_candidate',
      description: 'Share a job description (JD) with a candidate via chat.',
      inputSchema: descriptorToInputSchema(
        SHARE_JD_TO_CANDIDATE_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'share-jd-to-candidate',
        body,
      );
    },
  },

  {
    definition: {
      name: 'upload_jd',
      description:
        'Upload a job description file for use in sharing or search.',
      inputSchema: descriptorToInputSchema(UPLOAD_JD_INPUT_DESCRIPTOR),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'candidate-sourcing',
        'upload-jd',
        body,
      );
    },
  },

  {
    definition: {
      name: 'attach_file_to_project',
      description:
        'Attach a file the recruiter sent (a JD, a brief) to a project. Parses it into the project fields by default. Use the fileId from the "[Attached file: ... fileId=...]" line.',
      inputSchema: descriptorToInputSchema(
        ATTACH_FILE_TO_PROJECT_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'candidate-sourcing',
        'attach-file-to-project',
        body,
      );
    },
  },

  {
    definition: {
      name: 'send_whatsapp_file',
      description:
        'Send an AgentChat file (e.g. a computer screenshot) to the recruiter on WhatsApp. Use the fileId from the "[Attached file: ... fileId=...]" or "[screenshot ... fileId=...]" line.',
      inputSchema: descriptorToInputSchema(SEND_WHATSAPP_FILE_INPUT_DESCRIPTOR),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'whatsapp-agent',
        'send-file',
        body,
      );
    },
  },

  {
    definition: {
      name: 'send_bulk_chats_by_candidate_ids',
      description: 'Send the same message to multiple candidates by their IDs.',
      inputSchema: (() => {
        const baseSchema = descriptorToInputSchema(
          SEND_BULK_CHATS_BY_CANDIDATE_IDS_INPUT_DESCRIPTOR,
        );
        // Handle array type for candidateIds
        return {
          ...baseSchema,
          properties: {
            ...baseSchema.properties,
            candidateIds: {
              type: 'array',
              items: { type: 'string' },
              description: 'List of candidate IDs',
            },
          },
        };
      })(),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'send-bulk-chats-by-candidate-ids',
        body,
      );
    },
  },

  {
    definition: {
      name: 'list_whatsapp_templates',
      description:
        'List the WhatsApp templates that can be sent, with their purpose and whether Meta has approved them. Use before choosing a template.',
      inputSchema: descriptorToInputSchema(
        LIST_WHATSAPP_TEMPLATES_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'list-whatsapp-templates',
        body,
      );
    },
  },

  {
    definition: {
      name: 'select_whatsapp_template',
      description:
        'Choose which approved WhatsApp template to send when a free-form message cannot go out (e.g. the 24h window closed). Returns the template name and why it was chosen.',
      inputSchema: descriptorToInputSchema(
        SELECT_WHATSAPP_TEMPLATE_INPUT_DESCRIPTOR,
      ),
    },
    handler: async (args, config) => {
      const body = args as Record<string, unknown>;
      return callRestAPI(
        config.baseUrl,
        config.apiToken,
        'arx-chat',
        'select-whatsapp-template',
        body,
      );
    },
  },
];
