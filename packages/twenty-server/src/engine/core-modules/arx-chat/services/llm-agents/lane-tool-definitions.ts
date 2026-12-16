import { type ChatCompletionTool } from 'openai/resources';

// The candidate lane's tools, defined once and selected per stage. Before this
// the same tool was declared in two or three arrays, so a change to one copy
// left the others behind.
export const LANE_TOOL_DEFINITIONS = {
  share_jd: {
    type: 'function',
    function: {
      name: 'share_jd',
      description: 'Share the candidate JD',
    },
  },
  send_document: {
    type: 'function',
    function: {
      name: 'send_document',
      description:
        'Send a document (offer letter, joining letter, etc.) to the candidate on their channel. Pass the attachmentId the recruiter gave you, or a name to find the latest matching attachment tagged to this candidate.',
      parameters: {
        type: 'object',
        properties: {
          attachmentId: {
            type: 'string',
            description:
              'The attachment id the recruiter asked you to send, if given',
          },
          name: {
            type: 'string',
            description:
              'Optional document name to match when no attachmentId is given',
          },
          caption: {
            type: 'string',
            description: 'Optional short caption to send with the document',
          },
        },
      },
    },
  },
  update_candidate_profile: {
    type: 'function',
    function: {
      name: 'update_candidate_profile',
      description: 'Update the candidate profile',
      parameters: {
        type: 'object',
        properties: {
          candidateStatus: {
            type: 'string',
            description: 'The status of the candidate',
          },
        },
        required: ['candidateStatus'],
      },
    },
  },
  update_answer: {
    type: 'function',
    function: {
      name: 'update_answer',
      description: "Update the candidate's answer based on the question asked",
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: 'The question asked',
          },
          answer: {
            type: 'string',
            description: 'The answer provided by the candidate',
          },
        },
        required: ['question', 'answer'],
      },
    },
  },
  record_screening_answer: {
    type: 'function',
    function: {
      name: 'record_screening_answer',
      description:
        'Record one screening answer from the plan, with its 0–2 score. Use this instead of update_answer when a screening plan is given. Call it once per question, right after the candidate answers.',
      parameters: {
        type: 'object',
        properties: {
          questionId: {
            type: 'string',
            description:
              'The id of the plan question this answers, exactly as given',
          },
          answer: {
            type: 'string',
            description:
              "The candidate's answer, in their own words, trimmed to the facts",
          },
          score: {
            type: 'number',
            description:
              '0 = no evidence or wrong, 1 = partial or vague, 2 = specific with numbers, scope and outcome',
          },
        },
        required: ['questionId', 'answer', 'score'],
      },
    },
  },
  escalate_to_recruiter: {
    type: 'function',
    function: {
      name: 'escalate_to_recruiter',
      description:
        'The candidate asked something only the recruiter or the client can answer (e.g. exact salary approval, client policy, notice-period buyout). Call this instead of guessing, then tell the candidate you are checking.',
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: "The candidate's question, in one sentence",
          },
        },
        required: ['question'],
      },
    },
  },
  share_interview_link: {
    type: 'function',
    function: {
      name: 'share_interview_link',
      description:
        'Send the candidate their video interview link by email and mark the interview as shared. Creates the link if the candidate has none. Use it once the candidate agrees to record the video interview.',
    },
  },
  schedule_meeting: {
    type: 'function',
    function: {
      name: 'schedule_meeting',
      description:
        'Book the interview at one of the offered slots. Only a slot the recruiter offered can be booked; the tool refuses any other time.',
      parameters: {
        type: 'object',
        properties: {
          inputs: {
            type: 'object',
            description: 'Name of the candidate + Client Name',
            properties: {
              summary: {
                type: 'string',
                description: 'Summary of the meeting',
              },
              typeOfMeeting: {
                type: 'string',
                description:
                  'Type of the meeting, can be either Virtual or In-Person. Default is Virtual.',
              },
              location: {
                type: 'string',
                description: 'Location of the meeting',
              },
              description: {
                type: 'string',
                description: 'Description of the meeting',
              },
              startDateTime: {
                type: 'string',
                format: 'date-time',
                description:
                  'Start date and time of the meeting in ISO 8601 format',
              },
              endDateTime: {
                type: 'string',
                format: 'date-time',
                description:
                  'End date and time of the meeting in ISO 8601 format',
              },
              timeZone: {
                type: 'string',
                description: 'Time zone of the meeting',
              },
            },
            required: ['startDateTime', 'endDateTime', 'timeZone'],
          },
          candidateProfileDataNodeObj: {
            type: 'object',
            description: 'Profile data of the candidate',
            properties: {
              email: {
                type: 'string',
                format: 'email',
                description: 'Email of the candidate',
              },
            },
            required: ['email'],
          },
        },
        required: ['inputs', 'candidateProfileDataNodeObj'],
      },
    },
  },
  wait_then: {
    type: 'function',
    function: {
      name: 'wait_then',
      description:
        'Defer your own follow-up: stop replying now and run the instruction later. Use it when the candidate asked for time, or when a step should happen after a delay (e.g. send the video interview link tomorrow). Only one wait per turn.',
      parameters: {
        type: 'object',
        properties: {
          durationInMinutes: {
            type: 'number',
            description:
              'How long to wait, in minutes. At most 43200 (30 days).',
          },
          directive: {
            type: 'string',
            description:
              'What to do when the wait ends, in one or two sentences, as an instruction to yourself.',
          },
        },
        required: ['durationInMinutes', 'directive'],
      },
    },
  },
} as const satisfies Record<string, ChatCompletionTool>;

export type LaneToolName = keyof typeof LANE_TOOL_DEFINITIONS;

// Which tools each stage may call. The video interview is a tool inside
// startChat, not a stage, so it is listed there.
export const LANE_STAGE_TOOLS: Record<string, LaneToolName[]> = {
  startChat: [
    'share_jd',
    'send_document',
    'update_candidate_profile',
    'update_answer',
    'record_screening_answer',
    'escalate_to_recruiter',
    'share_interview_link',
    'schedule_meeting',
    'wait_then',
  ],
  startMeetingSchedulingChat: [
    'schedule_meeting',
    'send_document',
    'update_answer',
    'escalate_to_recruiter',
    'share_interview_link',
    'wait_then',
  ],
};
