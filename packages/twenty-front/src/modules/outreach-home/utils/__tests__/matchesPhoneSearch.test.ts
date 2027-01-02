import { matchesPhoneSearch } from '@/outreach-home/utils/matchesPhoneSearch';

describe('matchesPhoneSearch', () => {
  it.each([
    '9876543210',
    '919876543210',
    '+91 98765 43210',
    '(+91) 98765-43210',
    '09876543210',
    '00919876543210',
    '43210',
  ])('should match a saved number when searching %s', (query) => {
    expect(matchesPhoneSearch('+919876543210', query)).toBe(true);
  });

  it('should match a number saved without its country code', () => {
    expect(matchesPhoneSearch('9876543210', '+91 98765 43210')).toBe(true);
  });

  it.each(['', '+', '000', '321', '9876543211', 'plant 9876543210'])(
    'should not match when searching "%s"',
    (query) => {
      expect(matchesPhoneSearch('+919876543210', query)).toBe(false);
    },
  );

  it('should not match a person without a phone', () => {
    expect(matchesPhoneSearch(undefined, '9876543210')).toBe(false);
    expect(matchesPhoneSearch('', '9876543210')).toBe(false);
  });
});
