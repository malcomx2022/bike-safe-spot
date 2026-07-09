import { Router } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../auth/tokens.js';
import { primaryRole } from '../auth/roles.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { env } from '../env.js';
import { serializeProfile } from '../serializers.js';

const router = Router();

const signupSchema = z.object({
  email: z.string().email('Email invalide'),
  password: z.string().min(6, 'Le mot de passe doit contenir au moins 6 caractères'),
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

async function buildAuthResponse(userId: string, email: string, role: Role) {
  const accessToken = signAccessToken({ sub: userId, email, role });
  const refreshToken = signRefreshToken(userId);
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

    res.status(201).json(await buildAuthResponse(user.id, user.email, assignedRole));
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
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      throw new ApiError(401, 'Email ou mot de passe incorrect');
    }
    const role = primaryRole(user.roles);
    res.json(await buildAuthResponse(user.id, user.email, role));
  }),
);

// POST /api/auth/refresh
router.post(
  '/refresh',
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    const { refreshToken } = req.body as z.infer<typeof refreshSchema>;
    let userId: string;
    try {
      userId = verifyRefreshToken(refreshToken).sub;
    } catch {
      throw new ApiError(401, 'Refresh token invalide ou expiré');
    }
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { roles: true },
    });
    if (!user) {
      throw new ApiError(401, 'Utilisateur introuvable');
    }
    const role = primaryRole(user.roles);
    res.json(await buildAuthResponse(user.id, user.email, role));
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
