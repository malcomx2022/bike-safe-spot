import { Router } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signAccessToken } from '../auth/tokens.js';
import { passwordSchema } from '../auth/passwordPolicy.js';
import {
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllForUser,
} from '../auth/refreshTokens.js';
import { primaryRole } from '../auth/roles.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { env } from '../env.js';
import { serializeProfile } from '../serializers.js';

const router = Router();

const signupSchema = z.object({
  email: z.string().email('Email invalide'),
  password: passwordSchema,
  fullName: z.string().min(2, 'Le nom doit contenir au moins 2 caractères'),
  // Public signup only allows cyclist/owner. Admin requires an out-of-band code.
  role: z.enum(['cyclist', 'owner', 'admin']).default('cyclist'),
  adminCode: z.string().optional(),
});

const loginSchema = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(1, 'Mot de passe requis'),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(1),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Mot de passe actuel requis'),
  newPassword: passwordSchema,
});

async function buildAuthResponse(userId: string, email: string, role: Role, ip?: string | null) {
  const accessToken = signAccessToken({ sub: userId, email, role });
  const refreshToken = await issueRefreshToken(userId, ip);
  const profile = await prisma.profile.findUnique({ where: { id: userId } });
  return {
    accessToken,
    refreshToken,
    user: { id: userId, email, role },
    profile: serializeProfile(profile),
  };
}

// POST /api/auth/signup
router.post(
  '/signup',
  validateBody(signupSchema),
  asyncHandler(async (req, res) => {
    const { email, password, fullName, role, adminCode } = req.body as z.infer<typeof signupSchema>;

    // Privilege-escalation guard: a client can never self-assign admin/owner just
    // by asking. Admin requires the server-side secret code; owner is allowed as a
    // self-service marketplace role (as in the original app).
    let assignedRole: Role = 'cyclist';
    if (role === 'admin') {
      if (!env.adminSignupCode || adminCode !== env.adminSignupCode) {
        throw new ApiError(403, 'Code administrateur invalide');
      }
      assignedRole = 'admin';
    } else if (role === 'owner') {
      assignedRole = 'owner';
    }

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      throw new ApiError(409, 'Un compte existe déjà avec cet email');
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        profile: { create: { email, fullName } },
        roles: { create: { role: assignedRole } },
      },
    });

    res.status(201).json(await buildAuthResponse(user.id, user.email, assignedRole, req.ip));
  }),
);

// POST /api/auth/login
router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const user = await prisma.user.findUnique({
      where: { email },
      include: { roles: true },
    });

    // Account lockout: block while a lock window is active (before touching the hash).
    if (user?.lockedUntil && user.lockedUntil > new Date()) {
      throw new ApiError(423, 'Compte temporairement verrouillé suite à trop de tentatives. Réessayez plus tard.');
    }

    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      // Count the failure and lock the account once the threshold is reached.
      if (user) {
        const attempts = user.failedLoginAttempts + 1;
        const shouldLock = attempts >= env.authMaxFailedAttempts;
        await prisma.user.update({
          where: { id: user.id },
          data: shouldLock
            ? { failedLoginAttempts: 0, lockedUntil: new Date(Date.now() + env.authLockDurationMs) }
            : { failedLoginAttempts: attempts },
        });
      }
      throw new ApiError(401, 'Email ou mot de passe incorrect');
    }

    // Success: clear any accumulated failure state.
    if (user.failedLoginAttempts !== 0 || user.lockedUntil) {
      await prisma.user.update({
        where: { id: user.id },
        data: { failedLoginAttempts: 0, lockedUntil: null },
      });
    }
    const role = primaryRole(user.roles);
    res.json(await buildAuthResponse(user.id, user.email, role, req.ip));
  }),
);

// POST /api/auth/refresh — rotates the refresh token (one-time use, reuse = revoke).
router.post(
  '/refresh',
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
    const { userId, token: newRefreshToken } = await rotateRefreshToken(refreshToken, req.ip);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { roles: true },
    });
    if (!user) {
      throw new ApiError(401, 'Utilisateur introuvable');
    }
    const role = primaryRole(user.roles);
    const accessToken = signAccessToken({ sub: user.id, email: user.email, role });
    const profile = await prisma.profile.findUnique({ where: { id: user.id } });
    res.json({
      accessToken,
      refreshToken: newRefreshToken,
      user: { id: user.id, email: user.email, role },
      profile: serializeProfile(profile),
    });
  }),
);

// POST /api/auth/logout — revokes the presented refresh token (best-effort).
router.post(
  '/logout',
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    await revokeRefreshToken((req.body as z.infer<typeof refreshSchema>).refreshToken);
    res.status(204).end();
  }),
);

// POST /api/auth/change-password — authenticated; re-checks the current password,
// enforces the policy on the new one, then revokes every existing session.
router.post(
  '/change-password',
  authenticate,
  validateBody(changePasswordSchema),
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
    const user = await prisma.user.findUnique({ where: { id: req.user!.id }, include: { roles: true } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    if (!(await verifyPassword(currentPassword, user.passwordHash))) {
      throw new ApiError(400, 'Mot de passe actuel incorrect');
    }
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw new ApiError(400, "Le nouveau mot de passe doit différer de l'actuel");
    }
    const passwordHash = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    // Invalidate all sessions: existing refresh tokens can no longer be rotated.
    await revokeAllForUser(user.id);

    // Issue a fresh session for the caller so they stay logged in on this device.
    res.json(await buildAuthResponse(user.id, user.email, primaryRole(user.roles), req.ip));
  }),
);

// GET /api/auth/me
router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      include: { roles: true, profile: true },
    });
    if (!user) {
      throw new ApiError(404, 'Utilisateur introuvable');
    }
    const role = primaryRole(user.roles);
    res.json({
      user: { id: user.id, email: user.email, role },
      profile: serializeProfile(user.profile),
    });
  }),
);

export default router;
