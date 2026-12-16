import { HealthResponse } from '@erp-ocr/contract/shared';

/** Stamped into the image at build time (see the Dockerfiles); `dev` / `unknown` outside one. */
const APP_VERSION = process.env.APP_VERSION ?? 'dev';
const GIT_COMMIT = process.env.GIT_COMMIT ?? 'unknown';

/** The `/healthz` answer every server gives: no I/O. */
export const health = (): HealthResponse => ({
  status: 'UP',
  timestamp: new Date(),
  version: APP_VERSION,
  commit: GIT_COMMIT,
});
