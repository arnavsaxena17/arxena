import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

jest.mock(
  'src/engine/core-modules/arx-chat/services/messaging-controls',
  () => ({ MessagingControls: jest.fn() }),
);

describe('ToolCallingAgents.scheduleMeeting', () => {
  const createNewCalendarEvent = jest.fn();

  const book = async (
    interviewWith: 'client' | 'recruiter',
    clientEmails: string[],
  ) => {
    registerCandidateLane({
      bookInterviewSlot: async () => ({ booked: true, slot: {} }),
    } as never);

    return new ToolCallingAgents(
      {
        getWorkspaceIdFromToken: async () => 'workspace-1',
        getDataSourceSchema: () => 'workspace_1',
        executeWorkspaceRawQuery: async () =>
          clientEmails.map((email) => ({ email })),
      } as never,
      {} as never,
      undefined,
      { createNewCalendarEvent } as never,
    ).scheduleMeeting(
      {
        inputs: {
          startDateTime: '2030-01-10T10:00:00+05:30',
          endDateTime: '2030-01-10T10:30:00+05:30',
          timeZone: 'Asia/Kolkata',
        },
      },
      {
        id: 'candidate-1',
        name: 'Asha Rao',
        people: { emails: { primaryEmail: 'asha@home.example' } },
        candidateFlags: {
          interviewRound: { roundId: 'round-1', slots: [], interviewWith },
        },
      } as never,
      { id: 'project-1' } as never,
      'token-1',
    );
  };

  const invited = () =>
    createNewCalendarEvent.mock.calls[0][0].attendees.map(
      ({ email }: { email: string }) => email,
    );

  beforeEach(() => createNewCalendarEvent.mockReset());

  it('should invite the client too, without showing either the other address', async () => {
    await book('client', ['head@client.example']);

    expect(invited()).toEqual(['asha@home.example', 'head@client.example']);
    expect(createNewCalendarEvent.mock.calls[0][0]).toMatchObject({
      guestsCanSeeOtherGuests: false,
    });
  });

  it('should leave the client out of an interview with the recruiter', async () => {
    await book('recruiter', ['head@client.example']);

    expect(invited()).toEqual(['asha@home.example']);
  });

  it('should hand back the video link, so nobody makes a second event for one', async () => {
    createNewCalendarEvent.mockResolvedValue({
      event: { hangoutLink: 'https://meet.example/abc' },
    });

    expect(await book('client', ['head@client.example'])).toContain(
      'https://meet.example/abc',
    );
  });

  it('should say so when the client has no email to invite', async () => {
    expect(await book('client', [])).toContain('was not invited');
  });
});
