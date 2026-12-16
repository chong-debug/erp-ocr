import 'reflect-metadata';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

import { OrphanAccountCleanupContext } from '@erp-ocr/contract/auth';
import { container, Provider } from '@jig-software/mini-di';
import { ObjectId } from 'bson';

import { AppConfig, AppConfigFileSchema } from './config';
import { MigrationService } from './providers/MigrationService';
import { cleanupCutoff, OrphanAccountCleanupService } from './providers/OrphanAccountCleanupService';
import { createApp } from './setup';
import { stopApp } from './shutdown';

async function main() {
  const { values } = parseArgs({
    options: {
      config: { type: 'string', default: './volumes/config.json' },
      'min-age-hours': { type: 'string', default: '24' },
      'delete-account': { type: 'string', multiple: true },
      operator: { type: 'string' },
      'provisioning-stopped': { type: 'boolean' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.info(
      'Usage: node dist/cleanup-orphan-accounts.mjs [--config FILE] [--min-age-hours HOURS]\n' +
        '  Preview is the default; no accounts are deleted. Minimum age defaults to 24 hours.\n' +
        '  Delete reviewed IDs: --delete-account ID [--delete-account ID ...] --operator NAME --provisioning-stopped\n' +
        'Requirements: core database access, reachable internal auth API and matching serviceKey configuration.\n' +
        'Before deletion stop all core HTTP instances and all other provisioning callers, and drain in-flight work.\n' +
        '--provisioning-stopped acknowledges this maintenance condition; it does not enforce a distributed lock.\n' +
        'Reports account ID, username, creation time and status as JSON. Unlinked accounts may be intentional.\n' +
        'Unconfirmed results exit nonzero; inspect account state/audit history before repeating deletion.',
    );
    return;
  }
  const minAgeHours = Number(values['min-age-hours']);
  cleanupCutoff(minAgeHours);
  const rawIds = values['delete-account'] ?? [];
  if (rawIds.some((id) => !ObjectId.isValid(id)))
    throw new Error('Each --delete-account must be a 24-character hexadecimal account ID.');
  const operator = OrphanAccountCleanupContext.shape.operator.safeParse(values.operator);
  if (rawIds.length && (!values['provisioning-stopped'] || !operator.success))
    throw new Error(
      'Deletion requires --operator (1–200 characters) and --provisioning-stopped after stopping/draining provisioning.',
    );
  if (!rawIds.length && (values.operator !== undefined || values['provisioning-stopped']))
    throw new Error('Deletion options require explicit --delete-account IDs.');
  const config = AppConfigFileSchema.parse(JSON.parse(await readFile(values.config, 'utf8')));
  const app = await createApp({ config: Provider.value(AppConfig, config) });
  try {
    await (await container.resolve(MigrationService)).ensureMigrated();
    const service = await container.resolve(OrphanAccountCleanupService);
    const rows = rawIds.length
      ? await service.deleteSelected(
          rawIds.map((id) => new ObjectId(id)),
          {
            operator: values.operator!,
            provisioningStopped: !!values['provisioning-stopped'],
            minAgeHours,
          },
        )
      : await service.preview(minAgeHours);
    console.info(JSON.stringify({ mode: rawIds.length ? 'delete' : 'preview', minAgeHours, accounts: rows }, null, 2));
    if (rows.some(({ status }) => status === 'unconfirmed')) process.exitCode = 1;
  } finally {
    await stopApp(app);
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'Orphan account reconciliation failed.');
  process.exitCode = 1;
});
