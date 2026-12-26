import { type ChatCompletionTool } from 'openai/resources';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
} from 'twenty-shared/arx';

// The candidate lane's tools, defined once and selected per stage. Before this
// the same tool was declared in two or three arrays, so a change to one copy
// left the others behind.
export const LANE_TOOL_DEFINITIONS = {
  get_job_status: {
    type: 'function',
    function: {
      name: 'get_job_status',
      description:
        "Where this candidate stands in this role and what happens next. Call it when they ask about their application's status or next steps, and tell them only what it supports, in your own casual words. Never paste its text or list the open questions. Never add a reason or say they were rejected.",
    },
  },
  set_conversation_status: {
    type: 'function',
    function: {
      name: 'set_conversation_status',
      description: `Record where this conversation stands, whenever what the candidate says changes it. The recruiter works from it.

Statuses:
${buildCandidateConversationStatusGlossary()}

If several fit, use the one that matters most to the recruiter: asked to stop, then wrong person, then conversation over, then an interview to move, then interview booked, then a question waiting for the recruiter, then the candidate chasing us for a call, then screening finished, then the rest.
Judge salary, location and experience only against what this role asks for. A signed offer document is an acceptance, not a CV.
A status that ends the conversation needs a fact the candidate gave: "the salary is too low, wants 60 against 45" is one, "not interested" on its own is not, so ask why once unless they want to stop. CANDIDATE_OPTED_OUT and WRONG_CONTACT stop all messages at once, so send nothing more after them.`,
      parameters: {
        type: 'object',
        properties: {
          status: {
            type: 'string',
            enum: [...CANDIDATE_CONVERSATION_STATUS_VALUES],
          },
          reason: {
            type: 'string',
            description:
              'Why, from this conversation only. For a status that ends it: every reason, the key words they used, figures and places, how that compares with the role, and what could change their mind.',
          },
        },
        required: ['status', 'reason'],
      },
    },
  },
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
  set_reminder: {
    type: 'function',
    function: {
      name: 'set_reminder',
      description:
        'Set your own follow-up: you are woken later with the note. Use it when the candidate asked for time, when a step should happen after a delay (e.g. send the video interview link tomorrow), or to check back if they stay silent. It sends nothing by itself: whatever the candidate should read now, you still write as your reply. Only one is kept: a new one replaces it.',
      parameters: {
        type: 'object',
        properties: {
          note: {
            type: 'string',
            description:
              'What to do then, in one or two sentences, as an instruction to yourself.',
          },
          inMinutes: {
            type: 'number',
            description: 'Minutes from now. Give this or at.',
          },
          at: {
            type: 'string',
            description:
              'ISO 8601 time with offset, e.g. 2027-01-05T10:00:00+05:30',
          },
        },
        required: ['note'],
      },
    },
  },
} as const satisfies Record<string, ChatCompletionTool>;

export type LaneToolName = keyof typeof LANE_TOOL_DEFINITIONS;

// Which tools each stage may call. The video interview is a tool inside
// startChat, not a stage, so it is listed there.
export const LANE_STAGE_TOOLS: Record<string, LaneToolName[]> = {
  startChat: [
    'get_job_status',
    'set_conversation_status',
    'share_jd',
    'send_document',
    'update_answer',
    'record_screening_answer',
    'escalate_to_recruiter',
    'share_interview_link',
    'schedule_meeting',
    'set_reminder',
  ],
  startMeetingSchedulingChat: [
    'get_job_status',
    'set_conversation_status',
    'schedule_meeting',
    'send_document',
    'update_answer',
    'escalate_to_recruiter',
    'share_interview_link',
    'set_reminder',
  ],
};
