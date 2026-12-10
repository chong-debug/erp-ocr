import { Contract } from '@jig-software/trest-core';
import { Middleware } from 'koa';

/** Dispatch root probe paths through the existing prefixed controller, with no duplicate handlers or redirects. */
export const rootAliases = (prefix: string, contract: Contract): Middleware => {
  const paths = new Set(Object.values(contract).map((endpoint) => endpoint.path));
  return async (ctx, next) => {
    if (!paths.has(ctx.path)) return next();
    const originalURL = ctx.url;
    ctx.path = `${prefix}${ctx.path}`;
    try {
      await next();
    } finally {
      ctx.url = originalURL;
    }
  };
};
