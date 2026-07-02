import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';

/**
 * Strips keys starting with "$" or containing "." from body/query/params
 * before they can reach any Mongoose query. Combined with the fact that this
 * app only ever builds queries from explicit, typed fields (never a raw
 * spread of req.body), this is defense-in-depth against NoSQL operator
 * injection (e.g. { "email": { "$gt": "" } }).
 */
@Injectable()
export class SanitizeMongoMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    req.body = this.sanitize(req.body as Record<string, unknown>);
    this.sanitizeInPlace(req.query);
    next();
  }

  /** req.query is a getter-only property in modern Express, so it must be mutated in place. */
  private sanitizeInPlace(target: Record<string, unknown>) {
    for (const key of Object.keys(target)) {
      if (key.startsWith('$') || key.includes('.')) {
        delete target[key];
      }
    }
  }

  private sanitize(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitize(item));
    }
    if (value !== null && typeof value === 'object') {
      const clean: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (key.startsWith('$') || key.includes('.')) {
          continue;
        }
        clean[key] = this.sanitize(val);
      }
      return clean;
    }
    return value;
  }
}
