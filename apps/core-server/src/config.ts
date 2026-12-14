import { join } from 'node:path';

import { JobsConfig } from '@erp-ocr/jobs';
import { RuntimeSettings } from '@erp-ocr/schema';
import { Config } from '@jig-software/config-di';
import { WinstonLoggerOptions } from '@jig-software/logger-winston';
import { Inject } from '@jig-software/mini-di';
import { z } from 'zod';

import { AuditRetentionConfig } from './jobs/auditRetention';

const LogLevel = z.enum(['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly']);

export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** FS251 certificate extraction. */
export const Fs251Config = z.strictObject({
  /**
   * Tesseract language data (`eng`, `chi_tra`). Missing files are downloaded once from the tesseract.js CDN; for an
   * offline site, place `eng.traineddata` and `chi_tra.traineddata` here.
   */
  ocrDataPath: z
    .string()
    .min(1)
    .default(() => join(process.env.APP_VOLUMES_DIR || './volumes', 'tesseract')),
  /** Files per upload and pages read per file; later pages are reported as not read. */
  maxFiles: z.number().int().positive().max(500).default(100),
  maxFilePages: z.number().int().positive().max(500).default(80),
  /** Hong Kong Address Lookup Service, for geocoding certificate premises in vision jobs. */
  alsURL: z.string().url().default('https://www.als.gov.hk/lookup'),
});

/** Paid vision extraction through OpenRouter; without `apiKey`, only local OCR runs. */
export const OpenRouterConfig = z.strictObject({
  apiKey: z.string().min(1).optional(),
  /** Model namespaces that may be chosen, such as `qwen` for `qwen/qwen2.5-vl-72b-instruct`. */
  allowedFamilies: z
    .array(
      z
        .string()
        .regex(/^[a-z0-9][a-z0-9_-]*$/)
        .toLowerCase(),
    )
    .min(1)
    .default(['deepseek', 'qwen']),
  /** Reasoning and visible output share this cap; it also bounds the reserved cost. */
  maxOutputTokens: z.number().int().positive().default(16384),
  reasoningEffort: z.enum(REASONING_EFFORTS).default('low'),
});

export const AppConfigSchema = z.strictObject({
  jobs: JobsConfig.prefault({}),
  auditRetention: AuditRetentionConfig.prefault({}),
  fs251: Fs251Config.prefault({}),
  openRouter: OpenRouterConfig.prefault({}),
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
  authIssuer: z.string().min(1).default('template-auth-server'),
  authAudience: z.string().min(1).default('template-api'),
  authServiceURL: z.string().url().default('http://127.0.0.1:3101/api/v1'),
  authJwksURL: z.string().url().default('http://127.0.0.1:3101/.well-known/jwks.json'),
  /** Initial persistent runtime settings; used only when the database has no settings document yet. */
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
