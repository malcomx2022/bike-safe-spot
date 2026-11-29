import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../prisma.js';
import { ApiError } from '../http.js';

export const ORG_ROLES = ['owner', 'manager', 'staff', 'billing'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Restreint une route `/:id` d'organisation à ses membres ayant l'un des rôles donnés
 * (aucun rôle listé : tout membre).
 *
 * L'appartenance est **relue en base à chaque requête**, jamais portée par le token : un
 * membre retiré ou rétrogradé perd l'accès dès sa requête suivante.
 * - non-membre ou id invalide ⇒ 404, sans révéler que l'organisation existe ;
 * - organisation suspendue ⇒ 403 ;
 * - membre au rôle insuffisant ⇒ 403.
 *
 * L'appartenance trouvée est exposée dans `res.locals.membership`.
 */
export function requireOrgRole(...roles: OrgRole[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!req.user) throw new ApiError(401, 'Authentification requise');
      const orgId = req.params.id ?? '';
      if (!UUID.test(orgId)) throw new ApiError(404, 'Organisation introuvable');
      const membership = await prisma.organizationMember.findUnique({
        where: { orgId_userId: { orgId, userId: req.user.id } },
        include: { org: true },
      });
      if (!membership) throw new ApiError(404, 'Organisation introuvable');
      if (membership.org.status === 'suspended') throw new ApiError(403, 'Organisation suspendue');
      if (roles.length > 0 && !roles.includes(membership.role as OrgRole)) {
        throw new ApiError(403, 'Rôle insuffisant dans cette organisation');
      }
      res.locals.membership = membership;
      next();
    } catch (err) {
      next(err);
    }
  };
}
