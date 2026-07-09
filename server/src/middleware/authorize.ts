import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { ApiError } from '../http.js';

/**
 * Restricts a route to the given roles. Translates the role checks that the old
 * RLS policies expressed with `has_role(auth.uid(), '<role>')`.
 */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new ApiError(401, 'Authentification requise');
    }
    if (!roles.includes(req.user.role)) {
      throw new ApiError(403, 'Accès refusé');
    }
    next();
  };
}
