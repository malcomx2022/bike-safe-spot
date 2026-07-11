import type { Request, Response } from 'express';
import { env } from '../env.js';

// The refresh token is delivered to browsers as an httpOnly cookie so it is never
// reachable from JavaScript (mitigates XSS session theft). Scoped to /api/auth so it is
// only sent to the refresh/logout endpoints.
export const REFRESH_COOKIE = 'bsc_refresh';
const REFRESH_PATH = '/api/auth';

/** Cookie lifetime, mirroring JWT_REFRESH_TTL (e.g. "30d"); defaults to 30 days. */
function maxAgeMs(): number {
  const m = /^(\d+)\s*([smhd])$/.exec(env.jwtRefreshTtl.trim());
  if (!m) return 30 * 24 * 60 * 60 * 1000;
  const unit: Record<string, number> = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3 };
  return Number(m[1]) * unit[m[2]];
}

export function setRefreshCookie(res: Response, token: string): void {
  const sameSite = env.refreshCookieSameSite;
  res.cookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    // SameSite=None requires Secure; otherwise Secure only in production (HTTPS).
    secure: sameSite === 'none' || env.nodeEnv === 'production',
    sameSite,
    path: REFRESH_PATH,
    maxAge: maxAgeMs(),
  });
}

export function clearRefreshCookie(res: Response): void {
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_PATH });
}

/**
 * Resolves the refresh token from the httpOnly cookie (browsers) or, as a fallback, the
 * request body (non-browser API clients / tests). Cookie takes precedence.
 */
export function readRefreshToken(req: Request): string | undefined {
  const cookies = (req as Request & { cookies?: Record<string, string> }).cookies;
  const fromCookie = cookies?.[REFRESH_COOKIE];
  const fromBody = (req.body as { refreshToken?: string } | undefined)?.refreshToken;
  return fromCookie || fromBody;
}
