import {
  matchesOutreachPeopleQueueFilter,
  resolveOutreachPeopleQueueRows,
} from '@/outreach-home/utils/outreachPeopleQueueFilter';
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

describe('matchesOutreachPeopleQueueFilter', () => {
  it('should keep All as the full tab', () => {
    expect(
      matchesOutreachPeopleQueueFilter(
        person({ id: '2', name: 'B', stage: 'QUEUED' }),
        'all',
      ),
    ).toBe(true);
  });

  it('should match enrolled Candidate rows only', () => {
    expect(
      matchesOutreachPeopleQueueFilter(
        person({
          id: '1',
          name: 'A',
          candidateId: 'c1',
          stage: 'EMAIL_ENRICHING',
        }),
        'enrolled',
      ),
    ).toBe(true);
    expect(
      matchesOutreachPeopleQueueFilter(
        person({ id: '2', name: 'B', stage: 'QUEUED' }),
        'enrolled',
      ),
    ).toBe(false);
  });

  it('should count only people the sequencer queued as To send', () => {
    const queued = person({
      id: '1',
      name: 'A',
      candidateId: 'c1',
      isInOutreachSequence: true,
    });

    expect(matchesOutreachPeopleQueueFilter(queued, 'QUEUED')).toBe(true);
    expect(
      matchesOutreachPeopleQueueFilter(
        { ...queued, isInOutreachSequence: false },
        'QUEUED',
      ),
    ).toBe(false);
  });

  it('should use the chat status for people only the bot is chatting with', () => {
    const waiting = person({
      id: '1',
      name: 'A',
      candidateId: 'c1',
      stage: 'WHATSAPP_SENT',
      isInOutreachSequence: false,
      candConversationStatus: 'WAITING',
    });
    const talking = { ...waiting, candConversationStatus: 'TALKING' };

    expect(matchesOutreachPeopleQueueFilter(waiting, 'not_replied')).toBe(true);
    expect(matchesOutreachPeopleQueueFilter(talking, 'not_replied')).toBe(
      false,
    );
    expect(matchesOutreachPeopleQueueFilter(talking, 'chat:TALKING')).toBe(
      true,
    );
    expect(matchesOutreachPeopleQueueFilter(waiting, 'chat:TALKING')).toBe(
      false,
    );
  });
});

describe('resolveOutreachPeopleQueueRows', () => {
  it('should sort enrolled CRM rows above Redis discovery on All', () => {
    const rows = [
      person({ id: '1', name: 'Discovery', stage: 'QUEUED' }),
      person({
        id: '2',
        name: 'Enrolled',
        candidateId: 'c1',
        stage: 'EMAIL_ENRICHING',
      }),
    ];

    expect(resolveOutreachPeopleQueueRows(rows, 'all').map((row) => row.name)).toEqual([
      'Enrolled',
      'Discovery',
    ]);
  });

  it('should return only enrolled rows for Enrolled filter', () => {
    const rows = [
      person({ id: '1', name: 'Discovery', stage: 'QUEUED' }),
      person({
        id: '2',
        name: 'Enrolled',
        candidateId: 'c1',
        stage: 'EMAIL_ENRICHING',
      }),
    ];

    expect(resolveOutreachPeopleQueueRows(rows, 'enrolled')).toEqual([rows[1]]);
  });
});
