import {
  createEmployersMatch,
  employerMatchTokens,
} from 'src/engine/core-modules/outreach-command/utils/employer-match.util';

const CORPUS = [
  'Shree Cement Limited',
  'Shivam Cement Limited',
  'JSW Cement',
  'JSW Steel',
  'UltraTech Cement',
  'Dalmia Cement (Bharat) Ltd',
  'Cement Corporation of India Ltd',
  'Kajaria Ceramics Ltd',
  'Prime Ceramics Pvt Ltd',
  'Orient Electric',
  'Aditya Birla Insulators',
  'Samsung India Electronics Limited',
  'JWORLD Electronics India pvt ltd',
];

describe('employerMatchTokens', () => {
  it('should drop bracketed notes, M/s. and filler words', () => {
    expect(
      employerMatchTokens(
        'M/s. Aditya Birla Insulators (Aditya Birla) Pvt Ltd',
      ),
    ).toEqual(['aditya', 'birla', 'insulators']);
  });
});

describe('createEmployersMatch', () => {
  const employersMatch = createEmployersMatch(CORPUS);

  it.each([
    ['Aditya Birla Insulators (Aditya Birla)', 'ADITYA BIRLA INSULATORS'],
    ['Orient Electric', 'Orient Electric Limited Kolkata'],
    ['Andritz', 'andritz hydro pvt ltd'],
    ['Jsw', 'JSW Steel'],
    ['Roca Bathroom products pvt Ltd .', 'ROCA BHATHROOM PRODUCTS'],
    ['Kajaria Ceramics Ltd., New Delhi, India', 'Kajaria Ceramics Limited'],
    ['Modern Insulators', 'Modern Insulator'],
    ['JK Fenner India Limited', 'FENNER INDIA LIMITED.'],
    ['M S 4Mann Industries Pvt . Ltd', '4MANN INDUSTRIES'],
  ])('should match %s with %s', (first, second) => {
    expect(employersMatch(first, second)).toBe(true);
  });

  it.each([
    ['Shree Cement Limited', 'Shivam Cement Limited'],
    ['JSW Cement', 'JSW STEEL LIMITED'],
    ['Cement Corporation of India Ltd', 'Shree cement ltd'],
    ['Kajaria Ceramics', 'Prime Ceramics Pvt Ltd'],
    ['Samsung India Electronics Limited', 'JWORLD Electronics India pvt ltd'],
    ['Cement', 'Cimerwa cement Rawanda'],
    ['', 'Kajaria Ceramics'],
    ['NA', 'krishna Maruti Plastic Ltd.'],
  ])('should not match %s with %s', (first, second) => {
    expect(employersMatch(first, second)).toBe(false);
  });
});
