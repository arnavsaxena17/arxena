import {
  getStoredNumberVariants,
  isSamePhone,
  isStoredPhoneOfSender,
  parsePhone,
  parsePhoneInput,
  phonesFieldToE164,
  toPhonesField,
  toWhatsappDigits,
  toWhatsappJid,
} from '../phone-number';

describe('parsePhone', () => {
  it.each([
    ['+91 98209 76134', '+919820976134'],
    ['00919820976134', '+919820976134'],
    ['919820976134', '+919820976134'],
    ['+1 (415) 555-2671', '+14155552671'],
    ['971501234567', '+971501234567'],
  ])('should read %s as %s', (raw, expected) => {
    expect(parsePhone(raw)).toBe(expected);
  });

  it.each([
    '9820976134',
    '4155552671',
    '13812345678',
    '+4155552671',
    'View phone number',
    '',
    null,
    undefined,
  ])('should not guess a country for %s', (raw) => {
    expect(parsePhone(raw)).toBeNull();
  });

  it('should use the default country only for a number without one', () => {
    expect(parsePhone('9820976134', 'IN')).toBe('+919820976134');
    expect(parsePhone('9137654321', 'IN')).toBe('+919137654321');
    expect(parsePhone('+14155552671', 'IN')).toBe('+14155552671');
  });
});

describe('phonesFieldToE164', () => {
  it.each([
    ['9820976134', '+91', 'IN', '+919820976134'],
    ['9137654321', '+91', 'IN', '+919137654321'],
    ['4155552671', '+1', 'US', '+14155552671'],
    ['501234567', '+971', 'AE', '+971501234567'],
    ['91234567', '+65', 'SG', '+6591234567'],
    ['412345678', '+61', 'AU', '+61412345678'],
    ['15112345678', '+49', 'DE', '+4915112345678'],
    ['4155552671', '', 'US', '+14155552671'],
    ['919820976134', '+91', 'IN', '+919820976134'],
    ['+919820976134', '', '', '+919820976134'],
    ['+919820976134', '+91', '+91', '+919820976134'],
    ['9820976134', '', '+91', '+919820976134'],
    ['919820976134', '', '', '+919820976134'],
  ])(
    'should read number %s, calling code %s, country %s',
    (
      primaryPhoneNumber,
      primaryPhoneCallingCode,
      primaryPhoneCountryCode,
      expected,
    ) => {
      expect(
        phonesFieldToE164({
          primaryPhoneNumber,
          primaryPhoneCallingCode,
          primaryPhoneCountryCode,
        }),
      ).toBe(expected);
    },
  );

  it('should return null when the country is unknown or there is no number', () => {
    expect(phonesFieldToE164({ primaryPhoneNumber: '9820976134' })).toBeNull();
    expect(
      phonesFieldToE164({
        primaryPhoneNumber: '',
        primaryPhoneCallingCode: '+91',
      }),
    ).toBeNull();
    expect(phonesFieldToE164(null)).toBeNull();
  });
});

describe('WhatsApp formats', () => {
  it('should drop the plus', () => {
    expect(toWhatsappDigits('+919820976134')).toBe('919820976134');
    expect(toWhatsappJid('+919820976134')).toBe('919820976134@s.whatsapp.net');
  });
});

describe('isSamePhone', () => {
  it('should compare full numbers, not their last digits', () => {
    expect(isSamePhone('+919820976134', '919820976134')).toBe(true);
    expect(isSamePhone('+14155552671', '+914155552671')).toBe(false);
    expect(isSamePhone('', '')).toBe(false);
  });
});

describe('isStoredPhoneOfSender', () => {
  const stored = (number: string, callingCode = '', countryCode = '') => ({
    primaryPhoneNumber: number,
    primaryPhoneCallingCode: callingCode,
    primaryPhoneCountryCode: countryCode,
  });

  it.each([
    ['919820976134', stored('9820976134', '+91', 'IN')],
    ['+919820976134', stored('9820976134', '+91', 'IN')],
    ['919820976134@s.whatsapp.net', stored('9820976134', '+91', 'IN')],
    ['14155552671', stored('4155552671', '+1', 'US')],
    ['6591234567', stored('91234567', '+65', 'SG')],
    ['971501234567', stored('501234567', '+971', 'AE')],
    ['5215512345678', stored('5512345678', '+52', 'MX')],
    ['919820976134', stored('+919820976134')],
    ['919820976134', stored('919820976134', '+91', 'IN')],
    ['919820976134', stored('9820976134')],
  ])('should match sender %s to %o', (sender, phones) => {
    expect(isStoredPhoneOfSender(phones, sender)).toBe(true);
    expect(getStoredNumberVariants(sender)).toContain(
      phones.primaryPhoneNumber,
    );
  });

  it.each([
    ['14155552671', stored('4155552671', '+91', 'IN')],
    ['6591234567', stored('6591234567', '+91', 'IN')],
    ['919820976134', stored('9820976134', '+1', 'US')],
    ['919820976134', stored('9820976135', '+91', 'IN')],
    ['919820976134', stored('')],
    ['', stored('9820976134', '+91', 'IN')],
  ])('should not match sender %s to %o', (sender, phones) => {
    expect(isStoredPhoneOfSender(phones, sender)).toBe(false);
  });

  it('should match an additional phone with its own country', () => {
    const phones = {
      ...stored('9820976134', '+91', 'IN'),
      additionalPhones: [
        { number: '4155552671', callingCode: '+1', countryCode: 'US' },
      ],
    };

    expect(isStoredPhoneOfSender(phones, '14155552671')).toBe(true);
    expect(isStoredPhoneOfSender(phones, '914155552671')).toBe(false);
  });
});

describe('parsePhoneInput', () => {
  it.each([
    ['9820976134', '+919820976134'],
    ['9137654321', '+919137654321'],
    ['919820976134', '+919820976134'],
    ['14155552671', '+14155552671'],
    ['+14155552671', '+14155552671'],
    // A range the library does not know yet
    ['5123456789', '+915123456789'],
  ])('should read %s as %s', (raw, expected) => {
    expect(parsePhoneInput(raw)).toBe(expected);
  });

  it('should use the given country when the number has none', () => {
    expect(parsePhoneInput('4155552671', 'US')).toBe('+14155552671');
  });

  it.each(['', 'View phone number', '12345', '9.82098E+09', '+999123'])(
    'should refuse %p',
    (raw) => {
      expect(parsePhoneInput(raw)).toBeNull();
    },
  );
});

describe('toPhonesField', () => {
  it('should split a full number into its stored parts', () => {
    expect(toPhonesField('+971501234567')).toEqual({
      primaryPhoneNumber: '501234567',
      primaryPhoneCallingCode: '+971',
      primaryPhoneCountryCode: 'AE',
    });
  });
});
