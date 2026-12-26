import { redactCompanyNamesDeep } from 'src/engine/core-modules/client-agent/utils/redact-company-names.util';
import {
  matchJobsByName,
  parseAudience,
  resolveProjectStatus,
} from 'src/engine/core-modules/recruiter-agent/utils/job-status.util';

const jobs = [
  {
    id: '1',
    name: null,
    searchName: 'Ops Head — Modern Insulators — Abu Road',
  },
  { id: '2', name: 'Ops Head', searchName: null },
  { id: '3', name: 'Plant Head', searchName: null },
];

describe('matchJobsByName', () => {
  it.each([
    ['the plant head job', ['3']],
    ['ops head abu road', ['1']],
    ['Ops Head', ['2']],
    ['job ops head modern', ['1']],
    ['head', ['1', '2', '3']],
    ['finance manager', []],
    ['the job', []],
  ])('matches "%s"', (query, expected) => {
    expect(matchJobsByName(jobs, query).map((job) => job.id)).toEqual(expected);
  });
});

describe('resolveProjectStatus', () => {
  it.each([
    [{ projectStatus: null, isActive: null }, 'OPEN'],
    [{ projectStatus: 'OPEN', isActive: false }, 'CLOSED'],
    [{ projectStatus: 'FILLED', isActive: false }, 'FILLED'],
    [{ projectStatus: 'ON_HOLD', isActive: true }, 'ON_HOLD'],
  ])('reads %j as %s', (project, expected) => {
    expect(resolveProjectStatus(project)).toBe(expected);
  });
});

describe('parseAudience', () => {
  it('treats anything unlabelled as recruiter only', () => {
    expect(
      [null, undefined, '', 'client', 'CLIENT'].map(parseAudience),
    ).toEqual(['RECRUITER', 'RECRUITER', 'RECRUITER', 'RECRUITER', 'CLIENT']);
  });
});

describe('redactCompanyNamesDeep', () => {
  it('removes the name with or without its legal suffix, at any depth', () => {
    expect(
      redactCompanyNamesDeep(
        {
          job: { name: 'Ops Head — MODERN INSULATORS — Abu Road' },
          notes: ['Modern Insulators Ltd. wants two', 'Unmodern insulators'],
        },
        ['Modern Insulators Ltd.'],
      ),
    ).toEqual({
      job: { name: 'Ops Head — the end client — Abu Road' },
      notes: ['the end client wants two', 'Unmodern insulators'],
    });
  });
});
