import { type OutreachPersonRow } from '@/outreach-home/types/outreach-home.types';
import { sortPeopleByAttention } from '@/outreach-home/utils/sortPeopleByAttention';

const person = (
  id: string,
  overrides: Partial<OutreachPersonRow> = {},
): OutreachPersonRow => ({
  id,
  name: id,
  title: '',
  companyId: '',
  companyName: '',
  linkedinUrl: '',
  warmPath: '—',
  stage: 'QUEUED',
  email: '',
  ...overrides,
});

const message = (at: string) => ({ text: 'Hi', isFromCandidate: true, at });

describe('sortPeopleByAttention', () => {
  it('should put people waiting on the recruiter first and closed ones last', () => {
    const sorted = sortPeopleByAttention([
      person('closed', { candConversationStatus: 'CLOSED' }),
      person('new'),
      person('waiting', { candConversationStatus: 'WAITING' }),
      person('talking', { candConversationStatus: 'TALKING' }),
      person('replied in a sequence', {
        isInOutreachSequence: true,
        stage: 'REPLIED',
      }),
      person('needs recruiter', { candConversationStatus: 'NEEDS_RECRUITER' }),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual([
      'needs recruiter',
      'talking',
      'replied in a sequence',
      'waiting',
      'new',
      'closed',
    ]);
  });

  it('should order by latest message, then by fit', () => {
    const sorted = sortPeopleByAttention([
      person('low fit', { otherFields: { fitmentScore: 40 } }),
      person('high fit', { otherFields: { fitmentScore: 90 } }),
      person('older chat', {
        candConversationStatus: 'TALKING',
        lastMessage: message('2027-01-01T10:00:00Z'),
      }),
      person('newer chat', {
        candConversationStatus: 'TALKING',
        lastMessage: message('2027-01-02T10:00:00Z'),
      }),
    ]);

    expect(sorted.map(({ id }) => id)).toEqual([
      'newer chat',
      'older chat',
      'high fit',
      'low fit',
    ]);
  });
});
