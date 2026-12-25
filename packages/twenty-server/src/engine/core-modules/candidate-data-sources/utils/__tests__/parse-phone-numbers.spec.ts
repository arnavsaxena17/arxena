import { DataProcessingUtils } from 'src/engine/core-modules/candidate-data-sources/utils/data-processing.utils';
import { transformPhonesValue } from 'src/engine/core-modules/record-transformer/utils/transform-phones-value.util';

describe('DataProcessingUtils.parsePhoneNumbers', () => {
  const dataProcessingUtils = new DataProcessingUtils();

  it.each(['View phone number', 'N/A', '12', '+999123', ''])(
    'should return no phone when the value is %p',
    (value) => {
      expect(dataProcessingUtils.parsePhoneNumbers(value)).toEqual({
        primaryPhoneNumber: '',
        primaryPhoneCountryCode: '',
        primaryPhoneCallingCode: '',
        additionalPhones: [],
      });
    },
  );

  it('should send the ISO country code when the number is Indian', () => {
    expect(
      dataProcessingUtils.parsePhoneNumbers('+91 98765 43210'),
    ).toMatchObject({
      primaryPhoneNumber: '919876543210',
      primaryPhoneCountryCode: 'IN',
      primaryPhoneCallingCode: '+91',
    });
  });

  it('should keep the valid numbers when one of several is unusable', () => {
    const phones = dataProcessingUtils.parsePhoneNumbers([
      'View phone number',
      '9876543210',
      '+14155552671',
    ]);

    expect(phones.primaryPhoneNumber).toBe('919876543210');
    expect(phones.additionalPhones).toEqual([
      { number: '14155552671', callingCode: '+1', countryCode: 'US' },
    ]);
  });

  it('should only return phones that the CRM accepts', () => {
    const phones = dataProcessingUtils.parsePhoneNumbers(
      '9876543210, +442071838750, call me',
    );

    const stored = transformPhonesValue({ input: phones });

    expect(stored).toMatchObject({
      primaryPhoneNumber: '9876543210',
      primaryPhoneCountryCode: 'IN',
    });
    expect(JSON.parse(stored?.additionalPhones as string)).toEqual([
      { number: '2071838750', callingCode: '+44', countryCode: 'GB' },
    ]);
  });

  it.each([
    ['+1 415 555 2671', '14155552671', 'US'],
    ['+971 50 123 4567', '971501234567', 'AE'],
    ['+91 98765 43210', '919876543210', 'IN'],
  ])(
    'should read %s the same when it is cleaned twice',
    (raw, number, region) => {
      const once = dataProcessingUtils.cleanPhoneNumber(raw);

      expect(once).toBe(number);
      expect(dataProcessingUtils.parsePhoneNumbers([once])).toMatchObject({
        primaryPhoneNumber: number,
        primaryPhoneCountryCode: region,
      });
    },
  );
});
