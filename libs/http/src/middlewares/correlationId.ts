import { randomUUID } from 'crypto';

import { Middleware } from 'koa';

const HEADER = 'x-correlation-id';
const MAX_LENGTH = 200;

/** Honour an inbound correlation id if it is sane, otherwise mint one. Echoed on every response. */
export const correlationId = (): Middleware => async (ctx, next) => {
  const inbound = ctx.get(HEADER);
  ctx.state.correlationId = inbound && inbound.length <= MAX_LENGTH ? inbound : randomUUID();
  ctx.set(HEADER, ctx.state.correlationId);
  await next();
};
