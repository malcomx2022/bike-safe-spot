import type { NextFunction, Request, Response } from 'express';
import type { ZodType, ZodTypeDef } from 'zod';

/**
 * Validates and replaces `req.body` with the parsed result of a Zod schema. The input type
 * is left free so schemas with `transform` (normalisation) are accepted.
 */
export function validateBody<T>(schema: ZodType<T, ZodTypeDef, unknown>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.body = schema.parse(req.body);
    next();
  };
}
