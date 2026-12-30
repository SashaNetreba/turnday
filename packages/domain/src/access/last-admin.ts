import type { Role } from './is-allowed.js';

export interface Account {
  readonly id: string;
  readonly role: Role;
  readonly active: boolean;
}

/** A new role, a new active state, or both at once. A field left out stays as it is. */
export interface AccountChange {
  readonly id: string;
  readonly role?: Role;
  readonly active?: boolean;
}

function isActiveAdmin(account: Account): boolean {
  return account.role === 'ADMIN' && account.active;
}

/** R23b: true when there is an active admin before the change and none after it. An unknown id changes nothing. */
export function removesLastAdmin(accounts: readonly Account[], change: AccountChange): boolean {
  const after = accounts.map((account) =>
    account.id === change.id
      ? {
          id: account.id,
          role: change.role ?? account.role,
          active: change.active ?? account.active,
        }
      : account,
  );
  return accounts.some(isActiveAdmin) && !after.some(isActiveAdmin);
}
