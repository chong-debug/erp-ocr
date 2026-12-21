import { migrationsOf, type MigrationSet } from '@erp-ocr/migrate';

import { isDatabaseEmpty } from '../../shared/isDatabaseEmpty';
// Managed by new-migration.sh and remove-migration.sh: do not edit by hand.
import m0001 from './0001-2026-12-17';
import m0002 from './0002-2026-12-17';
import m0003 from './0003-2026-12-17';
import m0004 from './0004-2026-12-17';
import m0005 from './0005-2026-12-18';
import m0006 from './0006-2026-12-21';

// Managed by new-migration.sh and remove-migration.sh: do not edit by hand.
const MIGRATIONS = migrationsOf({
  '0001-2026-12-17': m0001,
  '0002-2026-12-17': m0002,
  '0003-2026-12-17': m0003,
  '0004-2026-12-17': m0004,
  '0005-2026-12-18': m0005,
  '0006-2026-12-21': m0006,
});

/** The core database's migration set. */
export const CORE_MIGRATIONS: MigrationSet = { name: 'core', migrations: MIGRATIONS, isEmpty: isDatabaseEmpty };
