import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import { CandidateService } from 'src/engine/core-modules/candidate-sourcing/services/candidate.service';

// It imports CandidateService back, which cannot load from this side
jest.mock(
  'src/engine/core-modules/candidate-sourcing/jobs/process-candidates.service',
  () => ({ ProcessCandidatesService: class {} }),
);

type Phones = {
  primaryPhoneNumber: string;
  primaryPhoneCallingCode: string;
  primaryPhoneCountryCode: string;
  additionalPhones?: unknown;
};

const buildService = (phones: Phones) => {
  const executeGraphQL = jest.fn().mockResolvedValue({
    data: {
      data: {
        candidates: {
          edges: [
            {
              node: {
                id: 'candidate-1',
                peopleId: 'person-1',
                people: { id: 'person-1', phones },
              },
            },
          ],
        },
      },
    },
  });
  const service = Object.assign(Object.create(CandidateService.prototype), {
    staticGraphQLService: { executeGraphQL },
    dataProcessingUtils: new DataProcessingUtils(),
  });

  return { service, executeGraphQL };
};

const indianPhones: Phones = {
  primaryPhoneNumber: '9820976134',
  primaryPhoneCallingCode: '+91',
  primaryPhoneCountryCode: 'IN',
  additionalPhones: [
    { number: '9812345678', callingCode: '+91', countryCode: 'IN' },
  ],
};

describe('CandidateService phones', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation();
    jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['9811111111', '9811111111', '+91', 'IN'],
    ['+1 415 555 2671', '4155552671', '+1', 'US'],
  ])(
    'should save the country with the number when the phone is edited to %s',
    async (typed, number, callingCode, countryCode) => {
      const { service, executeGraphQL } = buildService(indianPhones);

      await service.handlePhoneNumberUpdate('candidate-1', typed, 'token');

      expect(executeGraphQL.mock.calls[1][1].input.phones).toEqual({
        primaryPhoneNumber: number,
        primaryPhoneCallingCode: callingCode,
        primaryPhoneCountryCode: countryCode,
        additionalPhones: indianPhones.additionalPhones,
      });
    },
  );

  it('should refuse an edit when the number is not a phone', async () => {
    const { service, executeGraphQL } = buildService(indianPhones);

    await expect(
      service.handlePhoneNumberUpdate('candidate-1', '12345', 'token'),
    ).rejects.toThrow('12345 is not a valid phone number');
    expect(executeGraphQL).toHaveBeenCalledTimes(1);
  });

  it('should find an existing candidate when an upload has the same phone', async () => {
    const { service, executeGraphQL } = buildService(indianPhones);

    await expect(
      service.findCandidateIdsByEmailOrPhone(
        { phone_number: '+91 98209 76134' },
        'token',
      ),
    ).resolves.toEqual(['candidate-1']);
    expect(JSON.stringify(executeGraphQL.mock.calls[0][1])).toContain(
      '"9820976134"',
    );
  });

  it('should not match a candidate when the same digits are in another country', async () => {
    const { service } = buildService({
      primaryPhoneNumber: '9820976134',
      primaryPhoneCallingCode: '+1',
      primaryPhoneCountryCode: 'US',
    });

    await expect(
      service.findCandidateIdsByEmailOrPhone(
        { phone_number: '+919820976134' },
        'token',
      ),
    ).resolves.toEqual([]);
  });
});
