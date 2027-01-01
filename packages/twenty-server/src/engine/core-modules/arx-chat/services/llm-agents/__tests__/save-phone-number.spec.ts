import { ToolCallingAgents } from 'src/engine/core-modules/arx-chat/services/llm-agents/tool-calling-agents';
import { registerCandidateLane } from 'src/engine/core-modules/recruiter-agent/utils/candidate-lane-registry.util';

const scheduleWakeUp = jest.fn();
const executeGraphQL = jest.fn();

const save = (phone: string, primaryPhoneNumber = '') => {
  registerCandidateLane({ scheduleWakeUp } as never);

  return new ToolCallingAgents(
    { getWorkspaceIdFromToken: async () => 'w1' } as never,
    { executeGraphQL } as never,
  ).savePhoneNumber(
    { phone },
    {
      id: 'c1',
      peopleId: 'p1',
      people: { phones: { primaryPhoneNumber } },
    } as never,
    'token',
  );
};

describe('save_phone_number in the candidate chat', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    executeGraphQL.mockResolvedValue({
      data: { data: { updatePerson: {}, updateCandidate: {} } },
    });
  });

  it('should save the number, move the chat to WhatsApp and write there later', async () => {
    await expect(save('98765 43210')).resolves.toContain('Saved.');

    expect(executeGraphQL.mock.calls.map(([, variables]) => variables)).toEqual(
      [
        {
          idToUpdate: 'p1',
          input: {
            phones: {
              primaryPhoneNumber: '9876543210',
              primaryPhoneCallingCode: '+91',
              primaryPhoneCountryCode: 'IN',
            },
          },
        },
        { idToUpdate: 'c1', input: { messagingChannel: 'WHATSAPP_OFFICIAL' } },
      ],
    );
    expect(scheduleWakeUp).toHaveBeenCalledWith(
      expect.objectContaining({ candidateId: 'c1', kind: 'chat_follow_up' }),
    );
  });

  it.each([
    ['a number is already on record', '98765 43210', '9123456789'],
    ['the number is incomplete', '98765', ''],
  ])('should change nothing when %s', async (_case, phone, onRecord) => {
    await expect(save(phone, onRecord)).resolves.toContain('Not saved');

    expect(executeGraphQL).not.toHaveBeenCalled();
    expect(scheduleWakeUp).not.toHaveBeenCalled();
  });

  it('should stay on LinkedIn when the number could not be saved', async () => {
    executeGraphQL.mockResolvedValue({ data: { errors: [{}] } });

    await expect(save('98765 43210')).resolves.toContain('Could not save');

    expect(executeGraphQL).toHaveBeenCalledTimes(1);
    expect(scheduleWakeUp).not.toHaveBeenCalled();
  });
});
