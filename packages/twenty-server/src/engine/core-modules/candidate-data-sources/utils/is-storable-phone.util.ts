import { hasPhoneDigits } from 'src/engine/core-modules/candidate-data-sources/utils/scraped-placeholder.util';
import { transformPhonesValue } from 'src/engine/core-modules/record-transformer/utils/transform-phones-value.util';

// Runs the CRM's own phone validation, so this can never disagree with what the
// Person create accepts
export const isStorablePhone = ({
  number,
  callingCode,
  countryCode,
}: {
  number: string;
  callingCode: string;
  countryCode: string;
}): boolean => {
  if (!hasPhoneDigits(number)) {
    return false;
  }

  try {
    transformPhonesValue({
      input: {
        primaryPhoneNumber: number,
        primaryPhoneCallingCode: callingCode,
        primaryPhoneCountryCode: countryCode,
      },
    });

    return true;
  } catch {
    return false;
  }
};
