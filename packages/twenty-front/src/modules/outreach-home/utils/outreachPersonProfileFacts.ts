import { isNonEmptyString } from '@sniptt/guards';
import { normalizeFitmentScore } from 'twenty-shared/arx';
import { isDefined } from 'twenty-shared/utils';

import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import {
  readRawJsonCell,
  readRawJsonValue,
} from '@/outreach-home/utils/outreach-table-layout.util';

const MAX_PREVIOUS_EMPLOYERS = 2;

export const formatSalary = (value: unknown): string =>
  typeof value === 'number' && Number.isFinite(value)
    ? value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    : typeof value === 'string'
      ? value.trim()
      : '';

const readEmployerName = (job: unknown): string => {
  const company = (job as { company?: { name?: unknown } | null } | null)
    ?.company;

  return typeof company?.name === 'string' ? company.name.trim() : '';
};

// Employers before the current one, newest first as the source lists them
export const getPreviousEmployers = (person: OutreachPersonRow): string[] => {
  const experience = readRawJsonValue(person, 'otherFields.experience');

  if (!Array.isArray(experience)) {
    return [];
  }

  const seenNames = new Set([person.companyName.trim().toLowerCase(), '']);

  return experience
    .map(readEmployerName)
    .filter((name) => {
      const key = name.toLowerCase();
      const isNew = !seenNames.has(key);

      seenNames.add(key);

      return isNew;
    })
    .slice(0, MAX_PREVIOUS_EMPLOYERS);
};

// The background a recruiter checks before calling, shortest first
export const getOutreachPersonProfileFacts = (
  person: OutreachPersonRow,
): string[] => {
  const score = normalizeFitmentScore(
    readRawJsonValue(person, 'otherFields.fitmentScore'),
  );
  const years = readRawJsonCell(person, 'otherFields.inferredYearsExperience');
  const salary = formatSalary(
    readRawJsonValue(person, 'otherFields.inferredSalary'),
  );
  const notice = readRawJsonCell(person, 'otherFields.noticePeriod');

  return [
    isDefined(score) ? `Fit ${score}` : '',
    isNonEmptyString(years) ? `${years} yrs` : '',
    isNonEmptyString(salary) ? `Salary ${salary}` : '',
    isNonEmptyString(notice) && !/notice/i.test(notice)
      ? `Notice ${notice}`
      : notice,
    person.locationName ?? '',
  ].filter(isNonEmptyString);
};
