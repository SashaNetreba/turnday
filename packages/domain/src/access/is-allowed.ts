// Who may do what (docs/domain-model.md §5). Pure decision; the API asks it on every request.

export type Role = 'HOUSEKEEPER' | 'MANAGER' | 'ADMIN';

/** The signed-in user. A housekeeper always has a housekeeper link (R23) and her own toggle (R19a). */
export type Actor =
  | {
      readonly role: 'HOUSEKEEPER';
      readonly housekeeperId: string;
      readonly seesColleagues: boolean;
    }
  | { readonly role: 'MANAGER' | 'ADMIN' };

export type OfficeAction =
  | 'SET_COLLEAGUE_TOGGLE'
  | 'MANAGE_DRAFT'
  | 'MOVE_BY_HAND'
  | 'IMPORT_AND_GENERATE'
  | 'SET_TIME_OVERRIDE'
  | 'ENTER_AVAILABILITY'
  | 'MANAGE_SETTINGS'
  | 'MANAGE_REFERENCE_DATA'
  | 'MANAGE_INVITES'
  | 'CREATE_RESET_LINK'
  | 'MANAGE_USERS'
  | 'READ_ACCESS_LOG';

export type AccessRequest =
  /** `housekeeperId`: whose schedule. The policy decides whether it is her own or a colleague's. */
  | { readonly action: 'VIEW_PUBLISHED_SCHEDULE'; readonly housekeeperId: string }
  | { readonly action: OfficeAction };

/** Written out per action: an action without roles fails the typecheck. */
const ROLES_FOR: Record<OfficeAction, readonly Role[]> = {
  SET_COLLEAGUE_TOGGLE: ['MANAGER', 'ADMIN'], // R19a
  MANAGE_DRAFT: ['MANAGER', 'ADMIN'], // R26
  MOVE_BY_HAND: ['MANAGER', 'ADMIN'], // R26
  IMPORT_AND_GENERATE: ['MANAGER', 'ADMIN'], // R26
  SET_TIME_OVERRIDE: ['MANAGER', 'ADMIN'], // R26
  ENTER_AVAILABILITY: ['MANAGER', 'ADMIN'], // R26
  MANAGE_SETTINGS: ['MANAGER', 'ADMIN'], // R21
  MANAGE_REFERENCE_DATA: ['MANAGER', 'ADMIN'], // R26a
  MANAGE_INVITES: ['MANAGER', 'ADMIN'], // R22
  CREATE_RESET_LINK: ['MANAGER', 'ADMIN'], // R22b
  MANAGE_USERS: ['MANAGER', 'ADMIN'], // R23
  READ_ACCESS_LOG: ['MANAGER', 'ADMIN'], // R24
};

export function isAllowed(actor: Actor, request: AccessRequest): boolean {
  if (request.action !== 'VIEW_PUBLISHED_SCHEDULE') {
    return ROLES_FOR[request.action].includes(actor.role);
  }
  switch (actor.role) {
    case 'HOUSEKEEPER':
      // Her own (R19), or a colleague's while her toggle is on (R19a).
      return actor.housekeeperId === request.housekeeperId || actor.seesColleagues;
    case 'MANAGER':
      return true;
    case 'ADMIN':
      return true;
  }
}
