import { Router } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { asyncHandler } from '../http.js';
import { authenticate } from '../middleware/authenticate.js';
import { requireRole } from '../middleware/authorize.js';
import { validateBody } from '../middleware/validate.js';
import { primaryRole } from '../auth/roles.js';
import { serializeProfile } from '../serializers.js';

const router = Router();

router.use(authenticate, requireRole('admin'));

// GET /api/admin/stats — dashboard aggregates
router.get(
  '/stats',
  asyncHandler(async (_req, res) => {
    const [users, concierges, pending, paidReservations, commissionAgg] = await Promise.all([
      prisma.user.count(),
      prisma.conciergeService.count(),
      prisma.conciergeService.count({ where: { approvalStatus: 'pending' } }),
      prisma.reservation.findMany({ where: { paymentStatus: 'paid' }, select: { totalAmount: true } }),
      prisma.commission.aggregate({ _sum: { platformAmount: true } }),
    ]);
    const reservationsCount = await prisma.reservation.count();
    const revenue = paidReservations.reduce((s, r) => s + Number(r.totalAmount), 0);
    res.json({
      users,
      concierges,
      pending,
      reservations: reservationsCount,
      revenue: Math.round(revenue * 100) / 100,
      commission: Math.round(Number(commissionAgg._sum.platformAmount ?? 0) * 100) / 100,
    });
  }),
);

// GET /api/admin/users — list users with role
router.get(
  '/users',
  asyncHandler(async (_req, res) => {
    const users = await prisma.user.findMany({
      include: { profile: true, roles: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(
      users.map((u) => ({
        ...serializeProfile(u.profile),
        id: u.id,
        email: u.email,
        role: primaryRole(u.roles),
        created_at: u.createdAt.toISOString(),
      })),
    );
  }),
);

// PATCH /api/admin/users/:id/role — set a user's role (replaces their role set)
router.patch(
  '/users/:id/role',
  validateBody(z.object({ role: z.enum(['cyclist', 'owner', 'admin']) })),
  asyncHandler(async (req, res) => {
    const role = req.body.role as Role;
    await prisma.$transaction([
      prisma.userRole.deleteMany({ where: { userId: req.params.id } }),
      prisma.userRole.create({ data: { userId: req.params.id, role } }),
    ]);
    res.json({ id: req.params.id, role });
  }),
);

export default router;
