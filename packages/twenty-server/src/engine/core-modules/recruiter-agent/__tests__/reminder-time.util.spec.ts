import { resolveReminderTime } from 'src/engine/core-modules/recruiter-agent/utils/reminder-time.util';

const NOW = new Date('2026-12-26T10:00:00.000Z').getTime();

describe('resolveReminderTime', () => {
  it('should count minutes from now', () => {
    expect(resolveReminderTime({ inMinutes: 10 }, NOW)).toEqual({
      at: new Date('2026-12-26T10:10:00.000Z'),
    });
  });

  it('should accept an ISO time with an offset', () => {
    expect(
      resolveReminderTime({ at: '2026-12-27T10:00:00+05:30' }, NOW),
    ).toEqual({ at: new Date('2026-12-27T04:30:00.000Z') });
  });

  it.each([
    ['nothing', {}],
    ['both', { inMinutes: 5, at: '2026-12-27T10:00:00Z' }],
    ['no offset', { at: '2026-12-27T10:00:00' }],
    ['a date only', { at: '2026-12-27' }],
    ['the past', { at: '2026-12-25T10:00:00Z' }],
    ['zero minutes', { inMinutes: 0 }],
    ['not a number', { inMinutes: Number.NaN }],
    ['more than a year', { at: '2028-01-01T10:00:00Z' }],
  ])('should refuse %s', (_label, input) => {
    expect(resolveReminderTime(input, NOW)).toHaveProperty('error');
  });
});
