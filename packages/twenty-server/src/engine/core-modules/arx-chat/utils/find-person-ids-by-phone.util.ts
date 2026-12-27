import {
  getStoredNumberVariants,
  isStoredPhoneOfSender,
} from 'twenty-shared/utils';

type PersonPhoneRow = {
  id: string;
  number: string | null;
  callingCode: string | null;
  countryCode: string | null;
  additionalPhones: unknown;
};

// The people an incoming number belongs to in one workspace. SQL narrows on
// the number alone; the country is confirmed here, so +1 415 555 2671 never
// matches +91 41555 52671
export const findPersonIdsByPhone = async ({
  runQuery,
  schema,
  phone,
}: {
  runQuery: (sql: string, parameters: unknown[]) => Promise<unknown>;
  schema: string;
  phone: string;
}): Promise<string[]> => {
  const variants = getStoredNumberVariants(phone);

  if (variants.length === 0) {
    return [];
  }

  const rows = (await runQuery(
    `SELECT person."id", person."phonesPrimaryPhoneNumber" AS "number",
            person."phonesPrimaryPhoneCallingCode" AS "callingCode",
            person."phonesPrimaryPhoneCountryCode" AS "countryCode",
            person."phonesAdditionalPhones" AS "additionalPhones"
     FROM ${schema}.person person
     WHERE person."deletedAt" IS NULL
       AND (person."phonesPrimaryPhoneNumber" = ANY($1::text[])
         OR person."phonesAdditionalPhones"::text LIKE $2)`,
    [variants, `%${variants[0]}%`],
  )) as PersonPhoneRow[];

  return rows
    .filter((row) =>
      isStoredPhoneOfSender(
        {
          primaryPhoneNumber: row.number,
          primaryPhoneCallingCode: row.callingCode,
          primaryPhoneCountryCode: row.countryCode,
          additionalPhones: row.additionalPhones,
        },
        phone,
      ),
    )
    .map((row) => row.id);
};
