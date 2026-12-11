import {
  isWithinCandidateSendWindow,
  resolveCandidateTimeZone,
} from 'src/engine/core-modules/arx-chat/utils/candidate-send-window.util';

describe('isWithinCandidateSendWindow', () => {
  it('should use the candidate zone, not the server clock', () => {
    // 17:30 UTC = 23:00 IST (quiet) but 12:30 in New York (open)
    const now = new Date('2026-12-11T17:30:00.000Z');

    expect(isWithinCandidateSendWindow({ timeZone: 'Asia/Kolkata', now })).toBe(
      false,
    );
    expect(
      isWithinCandidateSendWindow({ timeZone: 'America/New_York', now }),
    ).toBe(true);
  });

  it('should open at 07:00 local time', () => {
    expect(
      isWithinCandidateSendWindow({
        timeZone: 'Asia/Kolkata',
        now: new Date('2026-12-11T01:30:00.000Z'),
      }),
    ).toBe(true);
  });
});

describe('resolveCandidateTimeZone', () => {
  it('should prefer the candidate, then the person, then the workspace', () => {
    expect(resolveCandidateTimeZone({ timeZone: 'Europe/London' }, 'UTC')).toBe(
      'Europe/London',
    );
    expect(
      resolveCandidateTimeZone({ people: { timeZone: 'Asia/Dubai' } }, 'UTC'),
    ).toBe('Asia/Dubai');
    expect(resolveCandidateTimeZone(null, 'Asia/Singapore')).toBe(
      'Asia/Singapore',
    );
  });

  it('should skip an invalid zone and fall back to IST', () => {
    expect(resolveCandidateTimeZone({ timeZone: 'Not/AZone' }, null)).toBe(
      'Asia/Kolkata',
    );
  });
});
