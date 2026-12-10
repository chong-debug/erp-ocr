import { JobsConfig } from '@erp-ocr/jobs';
import { RuntimeSettings } from '@erp-ocr/schema';
import { Config } from '@jig-software/config-di';
import { WinstonLoggerOptions } from '@jig-software/logger-winston';
import { Inject } from '@jig-software/mini-di';
import { z } from 'zod';

import { AuditRetentionConfig } from './jobs/auditRetention';

const LogLevel = z.enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']);

export const AppConfigSchema = z.strictObject({
  jobs: JobsConfig.prefault({}),
  auditRetention: AuditRetentionConfig.prefault({}),
  host: z.string().min(1).default('127.0.0.1'),
  port: z.number().int().min(0).max(65535).default(3100),
  apiPrefix: z
    .string()
    .regex(/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+$/)
    .default('/api/v1'),
  /** Zero ignores forwarded IP headers; configure the exact proxy count behind a site proxy. */
  trustedProxyCount: z.number().int().nonnegative().default(0),
  databaseURL: z.string().min(1),
  databaseName: z.string().min(1),
  /** Shared server credential; omission disables internal account and audit operations. */
  serviceKey: z.string().min(32).optional(),
  keyDirname: z.string().min(1).default('./volumes/keys'),
  authIssuer: z.string().min(1).default('template-auth-server'),
  authAudience: z.string().min(1).default('template-api'),
  accessTokenTtlSec: z.number().int().positive().max(3600).default(900),
  sessionAbsoluteTtlSec: z.number().int().positive().default(604800),
  /** Secure flag for both access-token and refresh-token cookies. */
  refreshCookieSecure: z.boolean().default(true),
  passwordMinLength: z.number().int().min(8).max(64).default(8),
  /** Reserved for auth policy values that need changing without redeploying. */
  runtimeSettings: RuntimeSettings.default({}),
  /** Bound connection selection and readiness checks when Mongo is unavailable. */
  mongoTimeoutMS: z.number().int().positive().default(3000),
  logDirname: z.string().min(1).optional(),
  printLogLevel: LogLevel.optional(),
  persistLogLevel: LogLevel.optional(),
  persistLogMaxFiles: z.number().int().positive().optional(),
});

export const AppConfig = Config.extend('AppConfig', AppConfigSchema);
export type AppConfig = Config.infer<typeof AppConfig>;

export class WinstonLoggerParamsFactory {
  @Inject()
  declare private appConfig: AppConfig;

  create(): [WinstonLoggerOptions] {
    return [
      {
        logDirname: this.appConfig.logDirname,
        printLogLevel: this.appConfig.printLogLevel,
        persistLogLevel: this.appConfig.persistLogLevel,
        persistLogMaxFiles: this.appConfig.persistLogMaxFiles,
      },
    ];
  }
}
