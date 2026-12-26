import {
  findGstNumbers,
  isValidGstNumber,
} from 'src/engine/core-modules/service-agreement/utils/gst-number.util';

// The published sample number of the GST portal documentation
const VALID = '27AAPFU0939F1ZV';

describe('GST numbers', () => {
  it('should accept a valid number typed with spaces or in lower case', () => {
    expect(isValidGstNumber(VALID)).toBe(true);
    expect(isValidGstNumber('27 aapfu0939f 1zv')).toBe(true);
  });

  it('should reject a mistyped number by its check digit', () => {
    expect(isValidGstNumber('27AAPFU0939F1ZW')).toBe(false);
    expect(isValidGstNumber('27AAPFU0938F1ZV')).toBe(false);
    expect(isValidGstNumber('not a number')).toBe(false);
  });

  it('should find each valid number in text once', () => {
    expect(
      findGstNumbers(`GSTIN: ${VALID}, again ${VALID}, bad 27AAPFU0939F1ZW`),
    ).toEqual([VALID]);
  });
});
