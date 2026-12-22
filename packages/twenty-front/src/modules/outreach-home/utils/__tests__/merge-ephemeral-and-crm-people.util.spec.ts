import {
  mergeEphemeralAndCrmPeople,
  normalizeOutreachPersonLinkedinKey,
} from '@/outreach-home/utils/merge-ephemeral-and-crm-people.util';
import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';

const person = (
  partial: Partial<OutreachPersonRow> & Pick<OutreachPersonRow, 'id' | 'name'>,
): OutreachPersonRow => ({
  title: '',
  companyId: '',
  companyName: '',
  linkedinUrl: '',
  warmPath: '—',
  stage: 'QUEUED',
  email: '',
  ...partial,
});

describe('normalizeOutreachPersonLinkedinKey', () => {
  it('should collapse country and www hosts to the same profile slug', () => {
    expect(
      normalizeOutreachPersonLinkedinKey(
        'https://in.linkedin.com/in/gautam-jatia-966344aa',
      ),
    ).toBe('in/gautam-jatia-966344aa');
    expect(
      normalizeOutreachPersonLinkedinKey(
        'https://www.linkedin.com/in/gautam-jatia-966344aa/',
      ),
    ).toBe('in/gautam-jatia-966344aa');
  });
});

describe('mergeEphemeralAndCrmPeople', () => {
  it('should prefer Candidate.outreachSequenceStage over Redis queued', () => {
    const ephemeral = person({
      id: 'redis-1',
      name: 'Gautam Jatia',
      linkedinUrl: 'https://www.linkedin.com/in/gautam-jatia-966344aa/',
      stage: 'QUEUED',
    });
    const crm = person({
      id: 'person-crm',
      candidateId: 'cand-1',
      name: 'Gautam Jatia',
      linkedinUrl: 'https://in.linkedin.com/in/gautam-jatia-966344aa',
      stage: 'CONNECTION_ACCEPTED',
    });

    const merged = mergeEphemeralAndCrmPeople([ephemeral], [crm]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.stage).toBe('CONNECTION_ACCEPTED');
    expect(merged[0]?.candidateId).toBe('cand-1');
  });

  it('should show a saved Naukri person once, with the current score', () => {
    const sourced = person({
      id: 'tab-1',
      name: 'Asha Rao',
      title: 'Plant Head',
      companyName: 'Tile Works',
      otherFields: { uniqueStringKey: 'asharao', fitmentScore: 91 },
    });
    const crm = person({
      id: 'person-1',
      candidateId: 'cand-1',
      name: 'Asha Rao',
      uniqueStringKey: 'asharao',
      otherFields: { fitmentScore: 100, email_address: 'a@example.com' },
    });
    const other = person({ id: 'tab-2', name: 'Asha Rao' });
    const merged = mergeEphemeralAndCrmPeople([sourced, other], [crm]);

    expect(merged).toHaveLength(2);
    expect(merged[0]).toMatchObject({
      candidateId: 'cand-1',
      title: 'Plant Head',
      companyName: 'Tile Works',
      otherFields: { fitmentScore: 91, email_address: 'a@example.com' },
    });
  });
});
