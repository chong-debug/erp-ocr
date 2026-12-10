import { readFileSync } from 'fs';

import { z } from 'zod';

const Target = z.strictObject({
  /** Labels it in the output; what `--target` selects. */
  name: z.string().min(1),
  /** The database, as the servers reach it. */
  databaseURL: z.string().min(1),
  databaseName: z.string().min(1),
  /** Which of the app's migration sets it takes (a name in `MIGRATION_SETS`, main.ts). */
  migrations: z.string(),
  /** Overrides the global `autoMigrate` for this database. */
  autoMigrate: z.boolean().optional(),
});

export const MigratorConfig = z.strictObject({
  /**
   * At startup (`start`), run pending migrations instead of failing. Off by default: in production their output is
   * reviewed and a long migration does not run inside a restart.
   */
  autoMigrate: z.boolean().default(false),
  /** Every database to migrate, in the order they are run. */
  targets: z
    .array(Target)
    .min(1)
    .refine((targets) => new Set(targets.map((t) => t.name)).size === targets.length, 'Target names must be unique.'),
});
export type MigratorConfig = z.infer<typeof MigratorConfig>;

/** Reads and checks the config; `sets` are the migration set names a target may take. */
export function readConfig(path: string, sets: readonly string[]): MigratorConfig {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read the config ${path}: ${(err as Error).message}`);
  }
  const parsed = MigratorConfig.refine(
    (config) => config.targets.every((t) => sets.includes(t.migrations)),
    `Each target's \`migrations\` must be one of: ${sets.join(', ')}.`,
  ).safeParse(json);
  if (!parsed.success) throw new Error(`The config ${path} is invalid: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
