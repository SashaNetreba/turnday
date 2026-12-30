import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { Account, AccountChange, Role } from '../../src/index.js';
import { removesLastAdmin } from '../../src/index.js';

const account = (id: string, role: Role, active = true): Account => ({ id, role, active });

const A = account('A', 'ADMIN');
const B = account('B', 'ADMIN');
const inactiveB = account('B', 'ADMIN', false);
const M = account('M', 'MANAGER');
const H = account('H', 'HOUSEKEEPER');

describe('R23b — last active admin', () => {
  it('R23b: demoting the only active admin removes the last admin', () => {
    expect(removesLastAdmin([A, M, H], { id: 'A', role: 'MANAGER' })).toBe(true);
  });

  it('R23b: deactivating the only active admin removes the last admin', () => {
    expect(removesLastAdmin([A, M, H], { id: 'A', active: false })).toBe(true);
  });

  it('R23b: an inactive second admin does not count', () => {
    expect(removesLastAdmin([A, inactiveB, M], { id: 'A', role: 'MANAGER' })).toBe(true);
  });

  it('R23b: with two active admins, either one can be demoted or deactivated', () => {
    const team = [A, B, M];

    expect(removesLastAdmin(team, { id: 'A', role: 'MANAGER' }), 'demote A').toBe(false);
    expect(removesLastAdmin(team, { id: 'A', active: false }), 'deactivate A').toBe(false);
    expect(removesLastAdmin(team, { id: 'B', role: 'MANAGER' }), 'demote B').toBe(false);
    expect(removesLastAdmin(team, { id: 'B', active: false }), 'deactivate B').toBe(false);
  });

  it('R23b: demoting an inactive admin is fine while another is active', () => {
    expect(removesLastAdmin([A, inactiveB], { id: 'B', role: 'MANAGER' })).toBe(false);
  });

  it('R23b: changing a manager or a housekeeper never removes the last admin', () => {
    const team = [A, M, H];

    expect(removesLastAdmin(team, { id: 'M', role: 'HOUSEKEEPER' }), 'demote M').toBe(false);
    expect(removesLastAdmin(team, { id: 'M', active: false }), 'deactivate M').toBe(false);
    expect(removesLastAdmin(team, { id: 'H', role: 'MANAGER' }), 'promote H').toBe(false);
    expect(removesLastAdmin(team, { id: 'H', active: false }), 'deactivate H').toBe(false);
  });

  it('R23b: with no active admin at all, no change is reported as removing the last one', () => {
    const team = [inactiveB, M];

    expect(removesLastAdmin(team, { id: 'B', role: 'MANAGER' }), 'demote B').toBe(false);
    expect(removesLastAdmin(team, { id: 'M', active: false }), 'deactivate M').toBe(false);
    expect(removesLastAdmin([], { id: 'A', active: false }), 'no accounts').toBe(false);
  });

  it('R23b: a change whose id is not in the list returns false and does not throw', () => {
    // Applied to everyone by mistake, this change would leave no admin.
    const change: AccountChange = { id: 'unknown', role: 'HOUSEKEEPER', active: false };

    expect(removesLastAdmin([A, M], change)).toBe(false);
  });

  it('R23b: demoting and deactivating the only active admin in one change removes the last admin', () => {
    const change: AccountChange = { id: 'A', role: 'HOUSEKEEPER', active: false };

    expect(removesLastAdmin([A, M], change)).toBe(true);
  });
});

const ids = ['U0', 'U1', 'U2', 'U3', 'U4', 'U5'];
const roleArb = fc.constantFrom<Role>('HOUSEKEEPER', 'MANAGER', 'ADMIN');

/** 1–6 accounts, at least one of them an active admin. */
const accountsArb: fc.Arbitrary<Account[]> = fc
  .tuple(
    fc.array(fc.record({ role: roleArb, active: fc.boolean() }), {
      minLength: 1,
      maxLength: ids.length,
    }),
    fc.nat(),
  )
  .map(([accounts, n]) =>
    accounts.map(({ role, active }, i) =>
      i === n % accounts.length
        ? account(`U${String(i)}`, 'ADMIN')
        : account(`U${String(i)}`, role, active),
    ),
  );

/** One field, both or none; the id may be unknown. */
const changeArb: fc.Arbitrary<AccountChange> = fc.record(
  { id: fc.constantFrom(...ids, 'unknown'), role: roleArb, active: fc.boolean() },
  { requiredKeys: ['id'] },
);

/** What the caller stores when the change is not refused; written apart from the code under test. */
const store = (accounts: readonly Account[], { id, ...fields }: AccountChange): Account[] =>
  accounts.map((a) => (a.id === id ? { ...a, ...fields } : a));

describe('R23b — properties', () => {
  it('R23b: starting with an active admin, any series of changes that skips the refused ones leaves an active admin', () => {
    fc.assert(
      fc.property(accountsArb, fc.array(changeArb, { maxLength: 30 }), (start, changes) => {
        let accounts = start;
        for (const change of changes) {
          if (!removesLastAdmin(accounts, change)) accounts = store(accounts, change);
          expect(accounts.some((a) => a.role === 'ADMIN' && a.active)).toBe(true);
        }
      }),
    );
  });
});
