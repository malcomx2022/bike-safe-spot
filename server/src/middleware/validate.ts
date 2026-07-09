import type { NextFunction, Request, Response } from 'express';
import type { ZodSchema } from 'zod';

/** Validates and replaces `req.body` with the parsed result of a Zod schema. */
export function validateBody<T>(schema: ZodSchema<T>) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.body = schema.parse(req.body);
    next();
  };
}
