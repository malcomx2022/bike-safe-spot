import jwt, { type SignOptions } from 'jsonwebtoken';
import type { Role } from '@prisma/client';
import { env } from '../env.js';

export interface AccessTokenPayload {
  sub: string; // user id
  email: string;
  role: Role;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  const options = { expiresIn: env.jwtAccessTtl } as SignOptions;
  return jwt.sign(payload, env.jwtAccessSecret, options);
}

/** Signs a refresh token whose `jti` claim is the given token id (for rotation/revocation). */
export function signRefreshToken(userId: string, jti: string): string {
  const options = { expiresIn: env.jwtRefreshTtl, jwtid: jti } as SignOptions;
  return jwt.sign({ sub: userId }, env.jwtRefreshSecret, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload & { iat?: number } {
  return jwt.verify(token, env.jwtAccessSecret) as AccessTokenPayload & { iat?: number };
}

export function verifyRefreshToken(token: string): { sub: string; jti: string; exp: number } {
  const decoded = jwt.verify(token, env.jwtRefreshSecret) as { sub: string; jti?: string; exp: number };
  return { sub: decoded.sub, jti: decoded.jti ?? '', exp: decoded.exp };
}
