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

export function signRefreshToken(userId: string): string {
  const options = { expiresIn: env.jwtRefreshTtl } as SignOptions;
  return jwt.sign({ sub: userId }, env.jwtRefreshSecret, options);
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  return jwt.verify(token, env.jwtAccessSecret) as AccessTokenPayload;
}

export function verifyRefreshToken(token: string): { sub: string } {
  return jwt.verify(token, env.jwtRefreshSecret) as { sub: string };
}
