import type { Role } from '@prisma/client';

const PRECEDENCE: Role[] = ['admin', 'owner', 'cyclist'];

/**
 * Derives a single "primary" role from a user's role rows, mirroring the
 * frontend which treats each account as having one role. Highest privilege wins.
 */
export function primaryRole(roles: { role: Role }[]): Role {
  for (const role of PRECEDENCE) {
    if (roles.some((r) => r.role === role)) return role;
  }
  return 'cyclist';
}
