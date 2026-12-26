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
      primaryPhoneNumber: '9876543210',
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

    expect(phones.primaryPhoneNumber).toBe('9876543210');
    expect(phones.additionalPhones).toEqual([
      { number: '4155552671', callingCode: '+1', countryCode: 'US' },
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
    ['+1 415 555 2671', '+14155552671', '4155552671', 'US'],
    ['+971 50 123 4567', '+971501234567', '501234567', 'AE'],
    ['+91 98765 43210', '+919876543210', '9876543210', 'IN'],
  ])(
    'should read %s the same when it is cleaned twice',
    (raw, e164, number, region) => {
      const once = dataProcessingUtils.cleanPhoneNumber(raw);

      expect(once).toBe(e164);
      expect(dataProcessingUtils.parsePhoneNumbers([once])).toMatchObject({
        primaryPhoneNumber: number,
        primaryPhoneCountryCode: region,
      });
    },
  );

  it('should keep the country and the additional phones when the phone is a stored one', () => {
    expect(
      dataProcessingUtils.parsePhoneNumbers({
        primaryPhoneNumber: '4155552671',
        primaryPhoneCallingCode: '+1',
        primaryPhoneCountryCode: 'US',
        additionalPhones: [
          { number: '91234567', callingCode: '+65', countryCode: 'SG' },
        ],
      }),
    ).toEqual({
      primaryPhoneNumber: '4155552671',
      primaryPhoneCallingCode: '+1',
      primaryPhoneCountryCode: 'US',
      additionalPhones: [
        { number: '91234567', callingCode: '+65', countryCode: 'SG' },
      ],
    });
  });

  it('should keep an Indian mobile whole when it starts with 91', () => {
    expect(dataProcessingUtils.cleanPhoneNumber('9137654321')).toBe(
      '+919137654321',
    );
  });

  it('should keep the spreadsheet key format that saved people have', () => {
    expect(
      dataProcessingUtils.generateUniqueStringKey(
        { phone: '9820976134' } as never,
        'spreadsheet_import' as never,
      ),
    ).toBe('spreadsheet_import|phone:919820976134');
  });
});
