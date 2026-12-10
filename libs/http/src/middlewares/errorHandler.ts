import { STATUS_CODES } from 'http';

import { Logger } from '@jig-software/logger';
import { Middleware } from 'koa';

import { ErrorMapper, toApiError } from '../errors';

/**
 * Outermost middleware. Unmatched router 404/405 responses and thrown failures leave as the `{message, code?, details?}`
 * envelope. `mappers` are the app's own errors (see `toApiError`).
 */
export const errorHandler =
  (logger: Logger, mappers: readonly ErrorMapper[] = []): Middleware =>
  async (ctx, next) => {
    try {
      await next();

      // Router metadata includes path-only middleware and wrong-method matches; require a layer for this method.
      const routeMatched =
        Array.isArray(ctx.matched) &&
        ctx.matched.some((layer: { methods: string[] }) => layer.methods.includes(ctx.method));
      if (!routeMatched) {
        if (ctx.status === 404) {
          ctx.status = 404;
          ctx.body = { message: `Cannot ${ctx.method} ${ctx.path}.` };
        } else if (ctx.status === 405) {
          ctx.status = 405;
          ctx.body = { message: STATUS_CODES[ctx.status] ?? 'Request failed.' };
        }
      }
    } catch (err) {
      const { status, body, unexpected } = toApiError(err, mappers);
      if (unexpected) {
        logger.error(err, { correlationId: ctx.state.correlationId, method: ctx.method, path: ctx.path });
      }
      ctx.status = status;
      ctx.body = body;
    }
  };
