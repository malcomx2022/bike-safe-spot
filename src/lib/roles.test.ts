import { describe, it, expect } from 'vitest';
import { ROLE_LABELS, roleLabel, receivesOwnerNotifications } from './roles';

// Rôles déclarés par le contrat d'API (src/lib/api.ts, AuthUser['role']).
const API_ROLES = ['cyclist', 'owner', 'admin'];

describe('roles', () => {
  it('translates every role the API can return', () => {
    for (const role of API_ROLES) {
      expect(ROLE_LABELS[role]).toBeTruthy();
      expect(roleLabel(role)).not.toBe(role);
    }
  });

  it('never leaks a raw or missing role to the interface', () => {
    expect(roleLabel(null)).toBe('Utilisateur');
    expect(roleLabel(undefined)).toBe('Utilisateur');
    expect(roleLabel('something_new')).toBe('Utilisateur');
  });

  it('reserves owner notifications to owners and admins', () => {
    expect(receivesOwnerNotifications('owner')).toBe(true);
    expect(receivesOwnerNotifications('admin')).toBe(true);
    expect(receivesOwnerNotifications('cyclist')).toBe(false);
    expect(receivesOwnerNotifications(null)).toBe(false);
  });
});
