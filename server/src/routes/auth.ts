import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { Role } from '@prisma/client';
import { prisma } from '../prisma.js';
import { ApiError, asyncHandler } from '../http.js';
import { hashPassword, verifyPassword, verifyPasswordOrDummy } from '../auth/password.js';
import { signAccessToken } from '../auth/tokens.js';
import { passwordSchema } from '../auth/passwordPolicy.js';
import { FULL_NAME_MAX } from '../auth/profileFields.js';
import {
  issueRefreshToken,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllForUser,
} from '../auth/refreshTokens.js';
import {
  createPasswordResetToken,
  verifyPasswordResetToken,
  claimPasswordResetToken,
  consumePasswordResetTokens,
} from '../auth/passwordReset.js';
import {
  createEmailVerificationToken,
  verifyEmailVerificationToken,
  consumeEmailVerificationTokens,
} from '../auth/emailVerification.js';
import { generateTotpSecret, totpKeyUri, generateRecoveryCodes } from '../auth/totp.js';
import { consumeTotp, storeRecoveryCodes, verifyMfaCode } from '../auth/mfa.js';
import { primaryRole } from '../auth/roles.js';
import { authenticate } from '../middleware/authenticate.js';
import { validateBody } from '../middleware/validate.js';
import { setRefreshCookie, clearRefreshCookie, readRefreshToken } from '../auth/cookies.js';
import { env } from '../env.js';
import { sendEmail, passwordResetEmailHtml, emailVerificationEmailHtml } from '../email.js';
import { serializeProfile } from '../serializers.js';
import { recordAudit } from '../audit.js';
import {
  assertCurrentPassword,
  assertFactor,
  clearLoginFailures,
  countLoginFailure,
  countUnknownEmailFailure,
  LOCKED_MESSAGE,
  releaseLoginAttempt,
  reserveLoginAttempt,
  unknownEmailLocked,
} from '../auth/lockout.js';
import { sameToken } from '../metrics.js';

/** Creates a verification token for the user and emails the confirmation link (best-effort). */
async function sendVerificationEmail(userId: string, email: string, fullName: string | null): Promise<void> {
  const rawToken = await createEmailVerificationToken(userId);
  if (!rawToken) return; // throttled: a verification email was sent very recently
  const verifyUrl = `${env.appUrl}/verify-email?token=${encodeURIComponent(rawToken)}`;
  await sendEmail({
    to: email,
    subject: 'Confirmez votre adresse email BikeConciergerie',
    html: emailVerificationEmailHtml({
      customerName: fullName ?? '',
      verifyUrl,
      expiresInHours: Math.round(env.emailVerificationTtlMs / 3_600_000),
    }),
  });
}

const router = Router();

/**
 * Version of the terms of service / privacy policy currently in force. Bump it
 * whenever the legal pages change so new consents are recorded against the new
 * text (existing users keep the version they actually accepted).
 */
export const TERMS_VERSION = '2026-12-09.1';

/**
 * Où en est l'utilisateur avec les CGU : la version qu'il a acceptée et celle en vigueur.
 * `terms_current = false` ⇒ le client lui présente la nouvelle version à accepter.
 */
function termsState(version: string | null | undefined) {
  return {
    terms_version: version ?? null,
    terms_required_version: TERMS_VERSION,
    terms_current: version === TERMS_VERSION,
  };
}

/**
 * Lot N : un email se compare sans la casse ni les espaces (« Jean@X.fr » et « jean@x.fr »
 * faisaient deux comptes, et la connexion échouait selon la casse tapée).
 */
const emailSchema = z.string().trim().toLowerCase().pipe(z.email('Email invalide').max(254));

/**
 * Email tel qu'il est enregistré : la forme normalisée si elle existe, sinon un ancien compte
 * écrit avec une autre casse (la migration du Lot N ne normalise pas les doublons à la casse près).
 */
async function storedEmail(email: string): Promise<string> {
  const exact = await prisma.user.findUnique({ where: { email }, select: { email: true } });
  if (exact) return exact.email;
  // Lot AE (E2) : `lower(email)` passe par l'index d'expression `users_email_lower_idx`
  // (un `ILIKE` parcourait toute la table à chaque connexion d'une adresse inconnue).
  const legacy = await prisma.$queryRaw<{ email: string }[]>`
    SELECT email FROM users WHERE lower(email) = lower(${email}) ORDER BY created_at ASC LIMIT 1`;
  return legacy[0]?.email ?? email;
}

const signupSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  fullName: z
    .string()
    .trim()
    .min(2, 'Le nom doit contenir au moins 2 caractères')
    .max(FULL_NAME_MAX, `Le nom doit contenir au plus ${FULL_NAME_MAX} caractères`),
  // Public signup only allows cyclist/owner. Admin requires an out-of-band code.
  role: z.enum(['cyclist', 'owner', 'admin']).default('cyclist'),
  adminCode: z.string().optional(),
  // GDPR: consent must be an explicit opt-in. The server records *its own* version
  // and timestamp — the client never supplies them.
  acceptTerms: z.literal(true, {
    error: () => 'Vous devez certifier avoir 18 ans ou plus et accepter les CGU et la politique de confidentialité',
  }),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Mot de passe requis'),
  // Optional TOTP / recovery code, required when the account has MFA enabled.
  code: z.string().optional(),
});

// The refresh token normally arrives in the httpOnly cookie; the body field is an
// optional fallback for non-browser API clients.
const refreshSchema = z.object({
  refreshToken: z.string().min(1).optional(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Mot de passe actuel requis'),
  newPassword: passwordSchema,
});

const forgotPasswordSchema = z.object({
  email: emailSchema,
});

const resetPasswordSchema = z.object({
  token: z.string().min(1, 'Jeton requis'),
  newPassword: passwordSchema,
});


/**
 * P1-16 : après un changement de second facteur, ferme les sessions des autres appareils et
 * redonne un cookie de refresh à celui qui vient d'agir (son access token reste valable).
 */
async function keepOnlyThisSession(req: Request, res: Response, userId: string): Promise<void> {
  await revokeAllForUser(userId, { keepPushSubscriptions: true });
  setRefreshCookie(res, await issueRefreshToken(userId, req.ip));
}

/** Schéma commun à l'activation et à la désactivation : le code et le mot de passe du compte. */
const mfaChangeSchema = z.object({
  code: z.string().min(1, 'Code requis'),
  password: z.string().min(1, 'Mot de passe requis'),
});

/**
 * Builds a session: the refresh token is kept OUT of the JSON body on purpose.
 * It travels only in the httpOnly cookie (see auth/cookies.ts); returning it in
 * the body would hand it back to JavaScript and void the anti-XSS mitigation.
 * Callers must send `body` to the client and the cookie separately.
 */
async function buildAuthSession(userId: string, email: string, role: Role, ip?: string | null) {
  const accessToken = signAccessToken({ sub: userId, email, role });
  const refreshToken = await issueRefreshToken(userId, ip);
  const [profile, dbUser] = await Promise.all([
    prisma.profile.findUnique({ where: { id: userId } }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { emailVerifiedAt: true, totpEnabled: true, termsVersion: true },
    }),
  ]);
  return {
    refreshToken,
    body: {
      accessToken,
      user: {
        id: userId,
        email,
        role,
        email_verified: dbUser?.emailVerifiedAt != null,
        mfa_enabled: dbUser?.totpEnabled ?? false,
        ...termsState(dbUser?.termsVersion),
      },
      profile: serializeProfile(profile),
    },
  };
}

// GET /api/auth/config — ce que le client a besoin de savoir avant d'afficher un
// formulaire. Public et sans secret : uniquement l'état du drapeau, jamais le code
// administrateur lui-même. Sans cette route, la page d'inscription administrateur
// laissait remplir tout un formulaire pour finir sur un 403 quand la fonction est
// désactivée — ce qui est le cas par défaut en production.
router.get('/config', (_req, res) => {
  res.json({ admin_signup_enabled: env.adminSignupEnabled && env.adminSignupCode !== '' });
});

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
      // Admin self-registration is disabled in production by default (provision admins
      // out-of-band). Even when enabled it still requires the server-side secret code.
      if (!env.adminSignupEnabled) {
        throw new ApiError(403, "L'inscription administrateur est désactivée");
      }
      // Lot AH (S4) : comparaison à temps constant — le code ne se devine pas caractère par caractère.
      if (!env.adminSignupCode || !sameToken(adminCode, env.adminSignupCode)) {
        throw new ApiError(403, 'Code administrateur invalide');
      }
      assignedRole = 'admin';
    } else if (role === 'owner') {
      assignedRole = 'owner';
    }

    const existing = await prisma.user.findUnique({ where: { email: await storedEmail(email) } });
    if (existing) {
      throw new ApiError(409, 'Un compte existe déjà avec cet email');
    }

    const passwordHash = await hashPassword(password);
    const user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        termsAcceptedAt: new Date(),
        termsVersion: TERMS_VERSION,
        profile: { create: { email, fullName } },
        roles: { create: { role: assignedRole } },
      },
    });

    // Send the email-verification link (best-effort; signup still succeeds if it fails).
    await sendVerificationEmail(user.id, user.email, fullName);

    await recordAudit({
      actorId: user.id,
      action: 'auth.signup',
      targetType: 'auth',
      targetId: user.id,
      metadata: { role: assignedRole, terms_version: TERMS_VERSION },
      ip: req.ip,
    });

    const session = await buildAuthSession(user.id, user.email, assignedRole, req.ip);
    setRefreshCookie(res, session.refreshToken);
    res.status(201).json(session.body);
  }),
);

// POST /api/auth/login
router.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const user = await prisma.user.findUnique({
      where: { email: await storedEmail(email) },
      include: { roles: true },
    });

    // Account lockout: block while a lock window is active (before touching the hash).
    // Lot S : une adresse sans compte se verrouille de même (`unknownEmailLocked`).
    // Lot AH : pour un compte, la tentative est réservée en base avant la vérification
    // (`reserveLoginAttempt`) — des essais simultanés ne passent pas tous la garde.
    if (user ? !(await reserveLoginAttempt(user.id)) : await unknownEmailLocked(email)) {
      await recordAudit({
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        targetType: 'auth',
        targetId: user?.id ?? null,
        metadata: { email, reason: 'locked' },
        ip: req.ip,
      });
      throw new ApiError(423, LOCKED_MESSAGE);
    }

    // Lot S : hash factice pour une adresse inconnue — même temps de réponse.
    if (!user || !(await verifyPasswordOrDummy(password, user.passwordHash))) {
      // Count the failure and lock the account once the threshold is reached.
      const locked = user ? await countLoginFailure(user) : false;
      await recordAudit({
        actorId: user?.id ?? null,
        action: 'auth.login_failed',
        targetType: 'auth',
        targetId: user?.id ?? null,
        metadata: { email, reason: user ? 'bad_password' : 'unknown_email' },
        ip: req.ip,
      });
      if (!user) await countUnknownEmailFailure(email, req.ip);
      if (locked && user) {
        await recordAudit({
          actorId: user.id,
          action: 'auth.account_locked',
          targetType: 'auth',
          targetId: user.id,
          metadata: { email },
          ip: req.ip,
        });
      }
      throw new ApiError(401, 'Email ou mot de passe incorrect');
    }

    // Suspended by an admin: no session, whatever the credentials.
    if (!user.isActive) {
      await releaseLoginAttempt(user.id);
      await recordAudit({
        actorId: user.id,
        action: 'auth.login_failed',
        targetType: 'auth',
        targetId: user.id,
        metadata: { email, reason: 'suspended' },
        ip: req.ip,
      });
      throw new ApiError(
        403,
        user.deletedAt ? 'Ce compte a été supprimé.' : 'Compte suspendu. Contactez le support.',
      );
    }

    // Second factor: if MFA is enabled, a valid TOTP / recovery code is required.
    if (user.totpEnabled) {
      const code = (req.body as z.infer<typeof loginSchema>).code;
      if (!code) {
        // Bon mot de passe, code pas encore saisi : la tentative n'est pas un échec.
        await releaseLoginAttempt(user.id);
        return res.status(401).json({ error: 'Code de vérification requis', mfa_required: true });
      }
      if (!(await verifyMfaCode(user, code))) {
        // P1-16 : un second facteur faux compte comme un mot de passe faux. Sans cela, qui
        // connaît le mot de passe essaie les 10^6 codes sans jamais être verrouillé.
        const locked = await countLoginFailure(user);
        await recordAudit({
          actorId: user.id,
          action: 'auth.login_failed',
          targetType: 'auth',
          targetId: user.id,
          metadata: { email, reason: 'mfa_invalid' },
          ip: req.ip,
        });
        if (locked) {
          await recordAudit({
            actorId: user.id,
            action: 'auth.account_locked',
            targetType: 'auth',
            targetId: user.id,
            metadata: { email, reason: 'mfa_invalid' },
            ip: req.ip,
          });
        }
        return res.status(401).json({ error: 'Code de vérification invalide', mfa_required: true });
      }
    }

    // Success: clear any accumulated failure state (la réservation de cet essai comprise).
    await clearLoginFailures(user.id);
    const role = primaryRole(user.roles);
    await recordAudit({
      actorId: user.id,
      action: 'auth.login',
      targetType: 'auth',
      targetId: user.id,
      metadata: { mfa: user.totpEnabled },
      ip: req.ip,
    });
    const session = await buildAuthSession(user.id, user.email, role, req.ip);
    setRefreshCookie(res, session.refreshToken);
    res.json(session.body);
  }),
);

// POST /api/auth/refresh — rotates the refresh token (one-time use, reuse = revoke).
router.post(
  '/refresh',
  validateBody(refreshSchema),
  asyncHandler(async (req, res) => {
    const presented = readRefreshToken(req);
    if (!presented) {
      throw new ApiError(401, 'Refresh token manquant');
    }
    const { userId, token: newRefreshToken } = await rotateRefreshToken(presented, req.ip);
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { roles: true },
    });
    if (!user) {
      throw new ApiError(401, 'Utilisateur introuvable');
    }
    if (!user.isActive) {
      throw new ApiError(403, 'Compte suspendu. Contactez le support.');
    }
    const role = primaryRole(user.roles);
    const accessToken = signAccessToken({ sub: user.id, email: user.email, role });
    const profile = await prisma.profile.findUnique({ where: { id: user.id } });
    setRefreshCookie(res, newRefreshToken);
    res.json({
      accessToken,
      user: { id: user.id, email: user.email, role },
      profile: serializeProfile(profile),
    });
  }),
);

// POST /api/auth/logout — revokes the presented refresh token and clears the cookie.
const logoutSchema = refreshSchema.extend({
  // Lot W : abonnement push de l'appareil qui se déconnecte, retiré avec sa session.
  push_endpoint: z.string().max(2048).optional(),
});

router.post(
  '/logout',
  validateBody(logoutSchema),
  asyncHandler(async (req, res) => {
    const presented = readRefreshToken(req);
    if (presented) {
      // Lot W : le compte n'est retenu que si le jeton est bien l'un des siens (empreinte).
      const userId = await revokeRefreshToken(presented);
      const endpoint = (req.body as z.infer<typeof logoutSchema>).push_endpoint;
      if (userId && endpoint) {
        await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
      }
      if (userId) {
        await recordAudit({ actorId: userId, action: 'auth.logout', targetType: 'auth', targetId: userId, ip: req.ip });
      }
    }
    clearRefreshCookie(res);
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
    await assertCurrentPassword(user, currentPassword, {
      context: 'password_change',
      ip: req.ip,
      failure: new ApiError(400, 'Mot de passe actuel incorrect'),
    });
    if (await verifyPassword(newPassword, user.passwordHash)) {
      throw new ApiError(400, "Le nouveau mot de passe doit différer de l'actuel");
    }
    const passwordHash = await hashPassword(newPassword);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash, passwordChangedAt: new Date() },
    });
    // Lot AD (S4) : un lien de réinitialisation envoyé avant (peut-être lu par un tiers dans une
    // boîte mail compromise) ne doit pas défaire ce changement.
    await consumePasswordResetTokens(user.id);
    // Invalidate all sessions: existing refresh tokens can no longer be rotated.
    await revokeAllForUser(user.id);

    await recordAudit({
      actorId: user.id,
      action: 'auth.password_change',
      targetType: 'auth',
      targetId: user.id,
      ip: req.ip,
    });

    // Issue a fresh session for the caller so they stay logged in on this device.
    const session = await buildAuthSession(user.id, user.email, primaryRole(user.roles), req.ip);
    setRefreshCookie(res, session.refreshToken);
    res.json(session.body);
  }),
);

// POST /api/auth/forgot-password — emails a one-time reset link. Always returns 200
// (never reveals whether the email is registered) to avoid account enumeration.
router.post(
  '/forgot-password',
  validateBody(forgotPasswordSchema),
  asyncHandler(async (req, res) => {
    const { email } = req.body as z.infer<typeof forgotPasswordSchema>;
    const user = await prisma.user.findUnique({ where: { email: await storedEmail(email) }, include: { profile: true } });
    if (user) {
      const rawToken = await createPasswordResetToken(user.id);
      await recordAudit({
        actorId: user.id,
        action: 'auth.password_reset_requested',
        targetType: 'auth',
        targetId: user.id,
        metadata: { throttled: rawToken === null },
        ip: req.ip,
      });
      if (rawToken) {
        // rawToken is null when throttled (a reset link was emailed very recently).
        const resetUrl = `${env.appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
        // Lot S : envoi sans attendre le fournisseur d'email — attendre son appel HTTP ralentissait
        // la réponse pour les seules adresses inscrites (écart de temps = énumération).
        void sendEmail({
          to: user.email,
          subject: 'Réinitialisation de votre mot de passe BikeConciergerie',
          html: passwordResetEmailHtml({
            customerName: user.profile?.fullName ?? '',
            resetUrl,
            expiresInMinutes: Math.round(env.passwordResetTtlMs / 60000),
          }),
        });
      }
    }
    res.json({ message: 'Si un compte existe pour cet email, un lien de réinitialisation a été envoyé.' });
  }),
);

// POST /api/auth/reset-password — consumes a valid token, sets the new password,
// and revokes all sessions and outstanding reset tokens.
router.post(
  '/reset-password',
  validateBody(resetPasswordSchema),
  asyncHandler(async (req, res) => {
    const { token, newPassword } = req.body as z.infer<typeof resetPasswordSchema>;
    // Lecture préalable (sans la prendre) : un lien invalide ne coûte pas un hachage bcrypt.
    const userId = await verifyPasswordResetToken(token);
    const invalidLink = new ApiError(400, 'Lien de réinitialisation invalide ou expiré');
    if (!userId) throw invalidLink;
    const passwordHash = await hashPassword(newPassword);
    // Lot S : le lien reçu par email prouve la maîtrise de l'adresse. Un compte jamais vérifié
    // devient vérifié ; une 2FA activée avant cette preuve (comptes antérieurs au lot S) a pu
    // l'être par quelqu'un d'autre — elle est retirée avec ses codes de secours.
    const before = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        emailVerifiedAt: true,
        totpEnabled: true,
        totpSecret: true,
        profile: { select: { stripeAccountId: true } },
      },
    });
    const unverified = !before?.emailVerifiedAt;
    const mfaReset = unverified && Boolean(before?.totpEnabled || before?.totpSecret);
    // Lot W : de même pour le compte de versement Stripe branché avant cette preuve — sinon
    // l'inconnu qui a ouvert le compte avec cette adresse recevait les revenus de sa titulaire.
    // Elle en rebranche un depuis son espace hôte ; un virement déjà parti n'est pas rattrapé.
    const payoutAccountReset = unverified && Boolean(before?.profile?.stripeAccountId);
    await prisma.$transaction(async (tx) => {
      // Lot AD (S4) : le lien est pris dans la transaction qui change le mot de passe — deux
      // envois simultanés du même lien n'en font passer qu'un (l'autre : 400, rien d'écrit).
      if ((await claimPasswordResetToken(tx, token)) !== userId) throw invalidLink;
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash,
          passwordChangedAt: new Date(),
          failedLoginAttempts: 0,
          lockedUntil: null,
          ...(unverified ? { emailVerifiedAt: new Date() } : {}),
          ...(mfaReset ? { totpEnabled: false, totpSecret: null, lastTotpStep: null } : {}),
        },
      });
      if (mfaReset) await tx.mfaRecoveryCode.deleteMany({ where: { userId } });
      if (payoutAccountReset) {
        await tx.profile.update({ where: { id: userId }, data: { stripeAccountId: null, payoutsEnabled: false } });
      }
    });
    // Invalidate every existing session — a reset should log out other devices.
    await revokeAllForUser(userId);
    await recordAudit({
      actorId: userId,
      action: 'auth.password_reset_completed',
      targetType: 'auth',
      targetId: userId,
      ...(unverified
        ? { metadata: { email_verified: true, mfa_reset: mfaReset, payout_account_reset: payoutAccountReset } }
        : {}),
      ip: req.ip,
    });
    res.json({ message: 'Mot de passe réinitialisé. Vous pouvez maintenant vous connecter.' });
  }),
);

// POST /api/auth/verify-email — confirms an email from the emailed token.
// Lot X : le lien ne vaut que pour la personne CONNECTÉE au compte qu'il confirme. Sans cela,
// qui ouvre un compte avec l'adresse d'un autre le faisait vérifier par la vraie titulaire (un
// simple clic sur le lien reçu) : 2FA, invitations et compte de versement lui étaient ouverts,
// et la reprise par « mot de passe oublié » ne nettoyait plus rien (compte déjà « vérifié »).
router.post(
  '/verify-email',
  authenticate,
  validateBody(z.object({ token: z.string().min(1, 'Jeton requis') })),
  asyncHandler(async (req, res) => {
    const userId = await verifyEmailVerificationToken(req.body.token as string);
    // Un jeton d'un autre compte répond comme un jeton inconnu (rien n'est consommé).
    if (!userId || userId !== req.user!.id) {
      throw new ApiError(400, 'Lien de vérification invalide ou expiré');
    }
    await prisma.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
    await consumeEmailVerificationTokens(userId);
    res.json({ message: 'Adresse email confirmée.' });
  }),
);

// POST /api/auth/resend-verification — re-sends the verification link to the caller.
router.post(
  '/resend-verification',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      include: { profile: true },
    });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    if (user.emailVerifiedAt) {
      throw new ApiError(400, 'Votre adresse email est déjà confirmée');
    }
    await sendVerificationEmail(user.id, user.email, user.profile?.fullName ?? null);
    res.json({ message: 'Un nouvel email de confirmation a été envoyé.' });
  }),
);

/**
 * Lot S : la 2FA exige une adresse vérifiée. Sinon, qui s'inscrit avec l'email d'un autre
 * pouvait l'activer et bloquer la vraie titulaire, même après qu'elle a repris le compte par
 * « mot de passe oublié ».
 */
function assertEmailVerifiedForMfa(user: { emailVerifiedAt: Date | null }): void {
  if (!user.emailVerifiedAt) {
    throw new ApiError(403, 'Confirmez d’abord votre adresse email pour activer la double authentification');
  }
}

// POST /api/auth/mfa/setup — begins TOTP enrolment: stores a pending secret and
// returns it + the otpauth URI (to render a QR). Not active until /mfa/enable.
router.post(
  '/mfa/setup',
  authenticate,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    if (user.totpEnabled) throw new ApiError(400, 'La double authentification est déjà activée');
    assertEmailVerifiedForMfa(user);
    const secret = generateTotpSecret();
    // Nouveau secret : l'anti-rejeu repart de zéro avec lui.
    await prisma.user.update({ where: { id: user.id }, data: { totpSecret: secret, lastTotpStep: null } });
    res.json({ secret, otpauth_url: totpKeyUri(secret, user.email) });
  }),
);

// POST /api/auth/mfa/enable — confirms enrolment with a valid code, activates MFA,
// and returns one-time recovery codes (shown once). Le mot de passe est exigé : une session
// volée ne suffit pas à enrôler l'application d'un tiers.
router.post(
  '/mfa/enable',
  authenticate,
  validateBody(mfaChangeSchema),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    assertEmailVerifiedForMfa(user);
    if (user.totpEnabled) throw new ApiError(400, 'La double authentification est déjà activée');
    if (!user.totpSecret) throw new ApiError(400, 'Commencez par /mfa/setup');
    await assertCurrentPassword(user, req.body.password, {
      context: 'mfa_enable',
      ip: req.ip,
      failure: new ApiError(400, 'Mot de passe incorrect'),
    });
    // Le code confirme l'enrôlement de l'application : une erreur de saisie n'est pas une
    // tentative d'intrusion (le mot de passe vient d'être vérifié), elle n'est pas comptée.
    if (!(await consumeTotp(user, req.body.code))) {
      throw new ApiError(400, 'Code de vérification invalide');
    }
    const recoveryCodes = generateRecoveryCodes();
    await prisma.user.update({ where: { id: user.id }, data: { totpEnabled: true } });
    await storeRecoveryCodes(user.id, recoveryCodes);
    await keepOnlyThisSession(req, res, user.id);
    await recordAudit({ actorId: user.id, action: 'auth.mfa_enabled', targetType: 'auth', targetId: user.id, ip: req.ip });
    res.json({ enabled: true, recovery_codes: recoveryCodes });
  }),
);

// POST /api/auth/mfa/disable — turns MFA off after the password and a valid TOTP / recovery code.
router.post(
  '/mfa/disable',
  authenticate,
  validateBody(mfaChangeSchema),
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) throw new ApiError(404, 'Utilisateur introuvable');
    if (!user.totpEnabled) throw new ApiError(400, 'La double authentification n’est pas activée');
    await assertCurrentPassword(user, req.body.password, {
      context: 'mfa_disable',
      ip: req.ip,
      failure: new ApiError(400, 'Mot de passe incorrect'),
    });
    // Comme à la connexion (P1-16) : un second facteur faux compte dans le verrouillage.
    await assertFactor(user, () => verifyMfaCode(user, req.body.code), {
      context: 'mfa_disable_code',
      ip: req.ip,
      failure: new ApiError(400, 'Code de vérification invalide'),
    });
    await prisma.$transaction([
      prisma.user.update({ where: { id: user.id }, data: { totpEnabled: false, totpSecret: null, lastTotpStep: null } }),
      prisma.mfaRecoveryCode.deleteMany({ where: { userId: user.id } }),
    ]);
    await keepOnlyThisSession(req, res, user.id);
    await recordAudit({ actorId: user.id, action: 'auth.mfa_disabled', targetType: 'auth', targetId: user.id, ip: req.ip });
    res.json({ enabled: false });
  }),
);

const acceptTermsSchema = z.object({ version: z.string().min(1).max(32) });

// POST /api/auth/accept-terms — acceptation de la version des CGU en vigueur par un
// utilisateur inscrit sous une version antérieure. Le client renvoie la version qu'il a
// affichée : si elle n'est plus la version en vigueur, rien n'est enregistré (409).
// Horodatée par le serveur et tracée, comme le consentement à l'inscription.
router.post(
  '/accept-terms',
  authenticate,
  validateBody(acceptTermsSchema),
  asyncHandler(async (req, res) => {
    const { version } = req.body as z.infer<typeof acceptTermsSchema>;
    if (version !== TERMS_VERSION) {
      throw new ApiError(409, 'Les conditions ont encore changé : rechargez la page pour lire la dernière version');
    }
    const user = await prisma.user.update({
      where: { id: req.user!.id },
      data: { termsAcceptedAt: new Date(), termsVersion: TERMS_VERSION },
      select: { termsVersion: true },
    });
    await recordAudit({
      actorId: req.user!.id,
      action: 'terms.accept',
      targetType: 'user',
      targetId: req.user!.id,
      metadata: { terms_version: TERMS_VERSION },
      ip: req.ip,
    });
    res.json(termsState(user.termsVersion));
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
      user: {
        id: user.id,
        email: user.email,
        role,
        email_verified: user.emailVerifiedAt != null,
        mfa_enabled: user.totpEnabled,
        ...termsState(user.termsVersion),
      },
      profile: serializeProfile(user.profile),
    });
  }),
);

export default router;
