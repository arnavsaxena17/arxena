import { type ChatCompletionTool } from 'openai/resources';
import {
  buildCandidateConversationStatusGlossary,
  CANDIDATE_CONVERSATION_STATUS_VALUES,
} from 'twenty-shared/arx';

// The candidate lane's tools, all of them available on every turn.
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

Use the one that tells the recruiter what matters most now, and put the detail in the note. Judge salary, location and experience only against what this role asks for.
Closing needs a fact the candidate gave: "the salary is too low, wants 60 against 45" is one, "not interested" on its own is not, so ask why once unless they want to stop. After CANDIDATE_OPTED_OUT or WRONG_CONTACT send nothing more.`,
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
              'The note: what is going on, from this conversation only, e.g. "asked to be called next week", "all questions answered". When it closes: every reason, the key words they used, figures and places, how that compares with the role, and what could change their mind. Only what has already happened: a tool you call in the same step may still fail.',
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
      description:
        'Share the JD with the candidate: in this chat, or by email when they ask for that.',
      parameters: {
        type: 'object',
        properties: {
          byEmail: {
            type: 'boolean',
            description: 'True when they asked for the JD by email',
          },
          email: {
            type: 'string',
            description:
              'The email address they gave in this chat; it is saved for them. Leave out to use the one on file.',
          },
        },
      },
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
  save_cv: {
    type: 'function',
    function: {
      name: 'save_cv',
      description:
        'File a document the candidate sent, in this chat or by email, as their CV. Call it once they have sent it, before you say you have it. Not for a signed offer, a letter or an ID. If several files could be the CV, it lists them: call it again with the right fileName.',
      parameters: {
        type: 'object',
        properties: {
          fileName: {
            type: 'string',
            description:
              'The file name as it appears in the chat or in the list this tool returned, if you know it',
          },
          byEmail: {
            type: 'boolean',
            description:
              "True when they say they emailed it: checks the recruiter's mailbox",
          },
          email: {
            type: 'string',
            description:
              'The address they sent it from, if they gave one; it is saved for them. Leave out to use the one on file.',
          },
        },
      },
    },
  },
  save_phone_number: {
    type: 'function',
    function: {
      name: 'save_phone_number',
      description:
        'Save the phone number the candidate gave you and move this chat to WhatsApp. Call it when they give a number and none is on record. It never replaces a saved number.',
      parameters: {
        type: 'object',
        properties: {
          phone: {
            type: 'string',
            description:
              'The number exactly as they gave it, with the country code if they gave one',
          },
        },
        required: ['phone'],
      },
    },
  },
  save_answer: {
    type: 'function',
    function: {
      name: 'save_answer',
      description:
        'Save what the candidate told you about something you needed to find out. Call it once per question, as soon as the answer is clear, including answers they gave without being asked.',
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description:
              'The question as it is written in your notes, or your own words when it is not there',
          },
          answer: {
            type: 'string',
            description:
              "The candidate's answer in their own words, trimmed to the facts. Never explain or fill in a part they left out or put off",
          },
        },
        required: ['question', 'answer'],
      },
    },
  },
  escalate_to_recruiter: {
    type: 'function',
    function: {
      name: 'escalate_to_recruiter',
      description:
        'The candidate asked something only the recruiter or the client can answer (e.g. client policy, notice-period buyout). Call this instead of guessing.',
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
        'Send the candidate their video interview link by email and mark the interview as shared. Creates the link if the candidate has none. Use it when they agree to record it, or when the goal asks for it.',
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
        'Set your own follow-up: you are woken later with the note. Use it when the candidate asked for time, when a step should happen after a delay (e.g. send the video interview link tomorrow), or to check back if they stay silent. It sends nothing by itself: whatever the candidate should read now, you still write as your reply. Your pending follow-ups, interview reminders included, are in the current context; pass a reminderId to move one or close it.',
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
          reminderId: {
            type: 'string',
            description: 'A pending follow-up, to move or close it',
          },
          isDone: {
            type: 'boolean',
            description: 'True closes the follow-up given in reminderId',
          },
        },
      },
    },
  },
} as const satisfies Record<string, ChatCompletionTool>;

export type LaneToolName = keyof typeof LANE_TOOL_DEFINITIONS;
