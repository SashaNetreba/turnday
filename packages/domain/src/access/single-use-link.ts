// Invites (R22, R22a) and password reset links (R22b): each works once and for a limited time.
// Dates here are UTC instants. Planning keeps its own wall-clock types (ADR 0003).

export interface SingleUseLink {
  readonly expiresAt: Date;
  readonly usedAt?: Date;
  readonly cancelledAt?: Date;
}

const HOUR_IN_MS = 60 * 60 * 1000;
const INVITE_HOURS = 7 * 24;
const RESET_LINK_HOURS = 24;

/** R22a: 7 days of 24 hours, also across a clock change. */
export function inviteExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + INVITE_HOURS * HOUR_IN_MS);
}

/** R22b: 24 hours, also across a clock change. */
export function resetLinkExpiresAt(createdAt: Date): Date {
  return new Date(createdAt.getTime() + RESET_LINK_HOURS * HOUR_IN_MS);
}

/** Not used, not cancelled, and still before its expiry; at exactly `expiresAt` it no longer works. */
export function isUsable(link: SingleUseLink, now: Date): boolean {
  return (
    link.usedAt === undefined &&
    link.cancelledAt === undefined &&
    now.getTime() < link.expiresAt.getTime()
  );
}
