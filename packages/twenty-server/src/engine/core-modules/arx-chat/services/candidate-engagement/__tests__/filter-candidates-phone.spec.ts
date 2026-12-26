import { FilterCandidates } from 'src/engine/core-modules/arx-chat/services/candidate-engagement/filter-candidates';

const candidate = (id: string, number: string, callingCode: string) => ({
  node: {
    id,
    project: { id: 'project-1', isActive: true },
    people: {
      id: `person-${id}`,
      phones: {
        primaryPhoneNumber: number,
        primaryPhoneCallingCode: callingCode,
      },
    },
  },
});

const indian = candidate('indian', '4155552671', '+91');
const american = candidate('american', '4155552671', '+1');

const buildService = (edges: ReturnType<typeof candidate>[]) =>
  new FilterCandidates(
    {} as never,
    {
      executeGraphQL: jest.fn(async (query: string) => ({
        data: {
          data: query.includes('FindManyPeople')
            ? {
                people: {
                  edges: edges.map((edge) => ({
                    node: {
                      ...edge.node.people,
                      candidates: { edges: [edge] },
                    },
                  })),
                },
              }
            : { candidates: { edges } },
        },
      })),
    } as never,
  );

describe('FilterCandidates phone lookup', () => {
  beforeEach(() => jest.spyOn(console, 'log').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('should give an incoming message to the person in the right country', async () => {
    const result = await buildService([
      indian,
      american,
    ]).getCandidateInformation(
      {
        phoneNumberFrom: '14155552671',
        phoneNumberTo: '',
        messageType: 'string',
        messages: [],
      } as never,
      'token',
    );

    expect(result.id).toBe('american');
  });

  it('should not give it to someone in another country', async () => {
    const result = await buildService([indian]).getCandidateInformation(
      {
        phoneNumberFrom: '14155552671',
        phoneNumberTo: '',
        messageType: 'string',
        messages: [],
      } as never,
      'token',
    );

    expect(result.id).not.toBe('indian');
  });

  it('should find a caller by full number', async () => {
    const person = await buildService([
      indian,
      american,
    ]).getPersonDetailsByPhoneNumber('+14155552671', 'token');

    expect(person?.id).toBe('person-american');
  });

  it('should accept a national number only while it points to one phone', async () => {
    const one = await buildService([indian]).getPersonDetailsByPhoneNumber(
      '4155552671',
      'token',
    );
    const two = await buildService([
      indian,
      american,
    ]).getPersonDetailsByPhoneNumber('4155552671', 'token');

    expect(one?.id).toBe('person-indian');
    expect(two).toBeUndefined();
  });
});
