import { afterAll, describe, expect, it, vi } from 'vitest';

import { inviteExpiresAt, isUsable, resetLinkExpiresAt } from '../../src/index.js';

// In UTC, adding wall-clock days by mistake gives the right answer, so the clock-change tests would prove nothing.
vi.stubEnv('TZ', 'Europe/London');
afterAll(() => {
  vi.unstubAllEnvs();
});

/** Hours ahead of UTC in the time zone that is really active, not the one that was asked for. */
const hoursAheadOfUtc = (instant: string): number => {
  const minutesBehind = new Date(instant).getTimezoneOffset();
  return minutesBehind === 0 ? 0 : -minutesBehind / 60;
};

function expectLondonTime(): void {
  const active = Intl.DateTimeFormat().resolvedOptions().timeZone;
  expect(
    {
      'at 00:59 UTC': hoursAheadOfUtc('2027-03-28T00:59:00Z'),
      'at 01:00 UTC': hoursAheadOfUtc('2027-03-28T01:00:00Z'),
    },
    `this file needs the time zone Europe/London, but ${active} is active`,
  ).toEqual({ 'at 00:59 UTC': 0, 'at 01:00 UTC': 1 });
}

const CREATED = new Date('2026-11-30T09:00:00Z'); // no clock change in the 7 days after it
const invite = { expiresAt: inviteExpiresAt(CREATED) };
const resetLink = { expiresAt: resetLinkExpiresAt(CREATED) };
const AN_HOUR_LATER = new Date('2026-11-30T10:00:00Z');
const TWO_HOURS_LATER = new Date('2026-11-30T11:00:00Z');

describe('R22 / R22a — invite', () => {
  it('R22a: an invite works 1 second before 7 days have passed', () => {
    expect(isUsable(invite, new Date('2026-12-07T08:59:59Z'))).toBe(true);
  });

  it('R22a: an invite is refused at exactly 7 days', () => {
    expect(isUsable(invite, new Date('2026-12-07T09:00:00Z'))).toBe(false);
  });

  it('R22a: a used invite is refused, although its 7 days have not passed', () => {
    expect(isUsable({ ...invite, usedAt: AN_HOUR_LATER }, TWO_HOURS_LATER)).toBe(false);
  });

  it('R22: a cancelled invite is refused, although its 7 days have not passed', () => {
    expect(isUsable({ ...invite, cancelledAt: AN_HOUR_LATER }, TWO_HOURS_LATER)).toBe(false);
  });
});

describe('R22b — password reset link', () => {
  it('R22b: a reset link works 1 second before 24 hours have passed', () => {
    expect(isUsable(resetLink, new Date('2026-12-01T08:59:59Z'))).toBe(true);
  });

  it('R22b: a reset link is refused at exactly 24 hours', () => {
    expect(isUsable(resetLink, new Date('2026-12-01T09:00:00Z'))).toBe(false);
  });

  it('R22b: a used reset link is refused, although its 24 hours have not passed', () => {
    expect(isUsable({ ...resetLink, usedAt: AN_HOUR_LATER }, TWO_HOURS_LATER)).toBe(false);
  });
});

describe('R22a / R22b — UK clock change on 28 March 2027', () => {
  const HALF_AN_HOUR_BEFORE = new Date('2027-03-28T00:30:00Z');

  it('R22a: an invite made just before the UK clock change works for exactly 168 hours', () => {
    expectLondonTime();
    const link = { expiresAt: inviteExpiresAt(HALF_AN_HOUR_BEFORE) };

    expect(isUsable(link, new Date('2027-04-04T00:29:59Z')), '1 second before').toBe(true);
    expect(isUsable(link, new Date('2027-04-04T00:30:00Z')), 'at 168 hours').toBe(false);
  });

  it('R22b: a reset link made just before the UK clock change works for exactly 24 hours', () => {
    expectLondonTime();
    const link = { expiresAt: resetLinkExpiresAt(HALF_AN_HOUR_BEFORE) };

    expect(isUsable(link, new Date('2027-03-29T00:29:59Z')), '1 second before').toBe(true);
    expect(isUsable(link, new Date('2027-03-29T00:30:00Z')), 'at 24 hours').toBe(false);
  });

  // No rule ID: it proves the setup of this file, not a rule.
  it('the time zone is Europe/London: GMT at 00:59 UTC and BST at 01:00 UTC on 28 March 2027', () => {
    expectLondonTime();
  });
});
