import { migrationsOf, type MigrationSet } from '@erp-ocr/migrate';

import { isDatabaseEmpty } from '../../shared/isDatabaseEmpty';

// Managed by new-migration.sh and remove-migration.sh: do not edit by hand.

// Managed by new-migration.sh and remove-migration.sh: do not edit by hand.
const MIGRATIONS = migrationsOf({});

/** The auth database's migration set. */
export const AUTH_MIGRATIONS: MigrationSet = { name: 'auth', migrations: MIGRATIONS, isEmpty: isDatabaseEmpty };
