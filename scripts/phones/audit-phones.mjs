#!/usr/bin/env node
// Reports how people's phones are stored in every workspace, and repairs the
// ones with only one possible reading.
//
//   PG_DATABASE_URL=... node scripts/phones/audit-phones.mjs                 # report, read-only
//   ... node scripts/phones/audit-phones.mjs --list                          # also list rows to review
//   ... node scripts/phones/audit-phones.mjs --schema <name> --apply --backup <file.json>
import { existsSync, writeFileSync } from 'node:fs';
import { parsePhoneNumberFromString } from 'libphonenumber-js/max';
import pg from 'pg';

const args = process.argv.slice(2);
const option = (name) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
const shouldApply = args.includes('--apply');
const backupFile = option('--backup');

if (!process.env.PG_DATABASE_URL) {
  console.error('Set PG_DATABASE_URL');
  process.exit(1);
}
if (shouldApply && (!option('--schema') || !backupFile)) {
  console.error('--apply needs --schema <name> and --backup <file.json>');
  process.exit(1);
}
if (shouldApply && existsSync(backupFile)) {
  console.error(`${backupFile} already exists; it may hold an earlier backup`);
  process.exit(1);
}

const parseValid = (value) => {
  const parsed = parsePhoneNumberFromString(value);

  return parsed?.isValid() ? parsed : undefined;
};
const toRepair = (parsed) => ({
  number: parsed.nationalNumber,
  callingCode: `+${parsed.countryCallingCode}`,
  countryCode: parsed.country ?? '',
});

const classify = ({ number, callingCode, countryCode }) => {
  const digits = number.replace(/\D/g, '');
  const callingDigits = callingCode.replace(/\D/g, '');

  if (number.startsWith('+')) {
    const parsed = parseValid(number);

    if (!parsed) return { kind: 'review: invalid full number' };
    if (callingDigits && callingDigits !== parsed.countryCallingCode) {
      return { kind: 'review: number and calling code disagree' };
    }

    return { kind: 'repair: full number in the number field', repair: toRepair(parsed) };
  }
  if (!callingDigits) {
    return { kind: 'review: no country' };
  }

  const parsed = parseValid(`+${callingDigits}${digits}`);

  if (parsed) {
    if (callingDigits === '91' && !/^[6-9]\d{9}$/.test(digits)) {
      return { kind: 'review: +91 but not an Indian mobile' };
    }
    if (!countryCode && parsed.country) {
      return { kind: 'repair: country missing', repair: toRepair(parsed) };
    }

    return { kind: 'ok' };
  }

  const withoutRepeatedCode = digits.startsWith(callingDigits)
    ? parseValid(`+${digits}`)
    : undefined;

  if (withoutRepeatedCode) {
    return {
      kind: 'repair: calling code repeated in the number',
      repair: toRepair(withoutRepeatedCode),
    };
  }

  return { kind: `review: not a valid +${callingDigits} number` };
};

const client = new pg.Client({ connectionString: process.env.PG_DATABASE_URL });
await client.connect();
await client.query(shouldApply ? 'BEGIN' : 'BEGIN READ ONLY');

const { rows: schemas } = await client.query(
  `SELECT table_schema AS name FROM information_schema.columns
   WHERE table_name = 'person' AND column_name = 'phonesPrimaryPhoneNumber'
     AND ($1::text IS NULL OR table_schema = $1) ORDER BY 1`,
  [option('--schema') ?? null],
);

for (const { name } of schemas) {
  const table = `${pg.escapeIdentifier(name)}.person`;
  const { rows } = await client.query(
    `SELECT id, "phonesPrimaryPhoneNumber" AS number,
            COALESCE("phonesPrimaryPhoneCallingCode", '') AS "callingCode",
            COALESCE("phonesPrimaryPhoneCountryCode", '') AS "countryCode"
     FROM ${table}
     WHERE COALESCE("phonesPrimaryPhoneNumber", '') <> '' AND "deletedAt" IS NULL
     ${shouldApply ? 'FOR UPDATE' : ''}`,
  );
  const results = rows.map((row) => ({ ...row, ...classify(row) }));
  const counts = {};

  for (const { kind } of results) counts[kind] = (counts[kind] ?? 0) + 1;
  console.log(`\n${name}: ${rows.length} phones`);
  for (const [kind, count] of Object.entries(counts).sort()) {
    console.log(`  ${String(count).padStart(6)}  ${kind}`);
  }
  if (args.includes('--list')) {
    for (const row of results.filter(({ kind }) => kind.startsWith('review'))) {
      console.log(`    ${row.id}  ${row.callingCode || '-'} ${row.number}  ${row.kind}`);
    }
  }
  if (!shouldApply) continue;

  const repairs = results.filter(({ repair }) => repair);

  writeFileSync(backupFile, JSON.stringify({ schema: name, rows: repairs }, null, 2));
  for (const { id, repair } of repairs) {
    await client.query(
      `UPDATE ${table} SET "phonesPrimaryPhoneNumber" = $2,
         "phonesPrimaryPhoneCallingCode" = $3, "phonesPrimaryPhoneCountryCode" = $4
       WHERE id = $1`,
      [id, repair.number, repair.callingCode, repair.countryCode],
    );
  }
  console.log(`  repaired ${repairs.length}; old values in ${backupFile}`);
}

await client.query('COMMIT');
await client.end();
