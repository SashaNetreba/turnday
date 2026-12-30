import { describe, expect, it } from 'vitest';

import type { AccessRequest, Actor, OfficeAction, Role } from '../../src/index.js';
import { isAllowed } from '../../src/index.js';

type Answer = 'allowed' | 'denied';

const toggleOff: Actor = { role: 'HOUSEKEEPER', housekeeperId: 'H1', seesColleagues: false };
const toggleOn: Actor = { role: 'HOUSEKEEPER', housekeeperId: 'H1', seesColleagues: true };
const manager: Actor = { role: 'MANAGER' };
const admin: Actor = { role: 'ADMIN' };

const scheduleOf = (housekeeperId: string): AccessRequest => ({
  action: 'VIEW_PUBLISHED_SCHEDULE',
  housekeeperId,
});
const answer = (actor: Actor, request: AccessRequest): Answer =>
  isAllowed(actor, request) ? 'allowed' : 'denied';

describe('R19 / R19a — who sees a published schedule', () => {
  it('R19: housekeeper H1, toggle off, sees her own published schedule → allowed', () => {
    expect(answer(toggleOff, scheduleOf('H1'))).toBe('allowed');
  });

  it("R19: manager sees H1's published schedule → allowed", () => {
    expect(answer(manager, scheduleOf('H1'))).toBe('allowed');
  });

  it("R19: admin sees H1's published schedule → allowed", () => {
    expect(answer(admin, scheduleOf('H1'))).toBe('allowed');
  });

  it("R19a: housekeeper H1, toggle off, sees H2's published schedule → denied", () => {
    expect(answer(toggleOff, scheduleOf('H2'))).toBe('denied');
  });

  it("R19a: housekeeper H1, toggle on, sees H2's published schedule → allowed", () => {
    expect(answer(toggleOn, scheduleOf('H2'))).toBe('allowed');
  });

  it("R19a: manager sees H2's published schedule → allowed", () => {
    expect(answer(manager, scheduleOf('H2'))).toBe('allowed');
  });

  it("R19a: admin sees H2's published schedule → allowed", () => {
    expect(answer(admin, scheduleOf('H2'))).toBe('allowed');
  });
});

interface OfficeRow {
  readonly rule: string;
  readonly does: string;
  readonly expected: Record<Role, Answer>;
}

// §5 of the domain model, written out by hand. A new action without a row fails the typecheck.
const officeRows: Record<OfficeAction, OfficeRow> = {
  SET_COLLEAGUE_TOGGLE: {
    rule: 'R19a',
    does: 'sets the colleague toggle',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MANAGE_DRAFT: {
    rule: 'R26',
    does: 'sees or edits a draft, or publishes it',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MOVE_BY_HAND: {
    rule: 'R26',
    does: 'moves a housekeeper by hand or resolves a move conflict',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  IMPORT_AND_GENERATE: {
    rule: 'R26',
    does: 'imports bookings or generates a schedule',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  SET_TIME_OVERRIDE: {
    rule: 'R26',
    does: 'sets a time override',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  ENTER_AVAILABILITY: {
    rule: 'R26',
    does: 'enters availability',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MANAGE_SETTINGS: {
    rule: 'R21',
    does: 'reads or changes settings',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MANAGE_REFERENCE_DATA: {
    rule: 'R26a',
    does: 'edits housekeepers or cottages',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MANAGE_INVITES: {
    rule: 'R22',
    does: 'sends or cancels an invite',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  CREATE_RESET_LINK: {
    rule: 'R22b',
    does: 'creates a password reset link',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  MANAGE_USERS: {
    rule: 'R23',
    does: 'lists users, changes a role, or activates or deactivates a user',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
  READ_ACCESS_LOG: {
    rule: 'R24',
    does: 'reads the access log',
    expected: { HOUSEKEEPER: 'denied', MANAGER: 'allowed', ADMIN: 'allowed' },
  },
};

// The toggle is on: it opens colleagues' schedules and nothing else.
const callers: { readonly name: string; readonly actor: Actor }[] = [
  { name: 'housekeeper H1', actor: toggleOn },
  { name: 'manager', actor: manager },
  { name: 'admin', actor: admin },
];

describe('R19a–R26a — office actions', () => {
  for (const action of Object.keys(officeRows) as OfficeAction[]) {
    const { rule, does, expected } = officeRows[action];
    for (const { name, actor } of callers) {
      it(`${rule}: ${name} ${does} → ${expected[actor.role]}`, () => {
        expect(answer(actor, { action })).toBe(expected[actor.role]);
      });
    }
  }
});
