import { timingSafeEqual } from 'node:crypto';

import { unauthenticated } from '@erp-ocr/http';
import type { Middleware } from 'koa';

/** Reject internal service calls when the key is absent, unconfigured or incorrect. */
export const requireServiceKey =
  (getKey: () => string | undefined): Middleware =>
  (ctx, next) => {
    const key = getKey();
    const supplied = ctx.get('x-service-key');
    if (!key || !supplied) throw unauthenticated();
    const expectedBuffer = Buffer.from(key);
    const suppliedBuffer = Buffer.from(supplied);
    if (expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(expectedBuffer, suppliedBuffer))
      throw unauthenticated();
    return next();
  };
