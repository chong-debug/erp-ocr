#!/usr/bin/env node
// Remove orphan PO files and unused messages from mirrored per-source catalogs.
// Usage: node scripts/clean-po.mjs [--sources <directory>] [--locales <directory>] [--source-locale <locale>] [--dry-run]
// Requires Node 22.19+ and the official Lingui CLI and PO formatter.
import { spawnSync } from 'node:child_process';
import {
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { formatter } from '@lingui/format-po';

const { values } = parseArgs({
  options: {
    sources: { type: 'string', default: 'src' },
    locales: { type: 'string', default: 'locales' },
    'source-locale': { type: 'string', default: 'en' },
    'dry-run': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  process.stdout.write(
    'Usage: node scripts/clean-po.mjs [--sources <directory>] [--locales <directory>] [--source-locale <locale>] [--dry-run]\n',
  );
  process.exit(0);
}

const sources = resolve(values.sources);
const locales = resolve(values.locales);
const macroImport = /@lingui\/(?:core|react)\/macro/;
for (const directory of [sources, locales]) {
  if (!statSync(directory).isDirectory()) throw new Error(`Expected a directory: ${directory}`);
}

// Finish discovery before deleting anything; a read error must not trigger partial cleanup.
const orphans = [];
const active = [];
const owners = new Set();
for (const locale of readdirSync(locales, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  const localeRoot = join(locales, locale.name);
  for (const file of readdirSync(localeRoot, { recursive: true })) {
    // Only this mirrored naming convention is eligible. Leave other catalog layouts and symlinks alone.
    if (!/\.[cm]?[jt]sx?\.po$/.test(file)) continue;
    const catalog = join(localeRoot, file);
    if (!lstatSync(catalog).isFile()) continue;
    const source = join(sources, file.slice(0, -3));
    const owner = statSync(source, { throwIfNoEntry: false });
    if (!owner?.isFile() || !macroImport.test(readFileSync(source, 'utf8'))) orphans.push(catalog);
    else {
      owners.add(source);
      active.push({ catalog, source, locale: locale.name });
    }
  }
}

// Extract into a temporary catalog set: native Lingui owns parsing and ID generation, while even dry-run never
// writes project catalogs. Only use the resulting IDs to prune existing entries, preserving live translations.
const po = formatter({ lineNumbers: false });
const liveIds = new Map();
if (owners.size) {
  const scratch = mkdtempSync(join(tmpdir(), 'lingui-clean-'));
  try {
    const entries = [...owners].sort((a, b) => a.localeCompare(b));
    const config = join(scratch, 'lingui.config.json');
    writeFileSync(
      config,
      JSON.stringify({
        rootDir: sources,
        locales: [values['source-locale']],
        sourceLocale: values['source-locale'],
        catalogs: entries.map((source, index) => ({
          path: join(scratch, '{locale}', String(index)),
          include: [source],
        })),
      }),
    );
    const cli = fileURLToPath(new URL('./lingui.js', import.meta.resolve('@lingui/cli')));
    const extraction = spawnSync(process.execPath, [cli, 'extract', '--clean', '--workers', '1', '--config', config], {
      encoding: 'utf8',
      maxBuffer: 10 * 1024 * 1024,
    });
    if (extraction.error) throw extraction.error;
    if (extraction.status !== 0)
      throw new Error(`Lingui cleanup extraction failed:\n${extraction.stdout}${extraction.stderr}`);
    for (const [index, source] of entries.entries()) {
      liveIds.set(
        source,
        new Set(Object.keys(po.parse(readFileSync(join(scratch, values['source-locale'], `${index}.po`), 'utf8')))),
      );
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

const updates = [];
for (const { catalog, source, locale } of active) {
  const ids = liveIds.get(source);
  if (!ids.size) {
    orphans.push(catalog);
    continue;
  }
  const existing = readFileSync(catalog, 'utf8');
  const messages = po.parse(existing);
  const unused = Object.keys(messages).filter((id) => !ids.has(id));
  if (!unused.length) continue;
  for (const id of unused) delete messages[id];
  updates.push({
    catalog,
    count: unused.length,
    contents: po.serialize(messages, { locale, sourceLocale: values['source-locale'], existing }),
  });
}

for (const { catalog, count, contents } of updates.sort((a, b) => a.catalog.localeCompare(b.catalog))) {
  if (!values['dry-run']) writeFileSync(catalog, contents);
  process.stdout.write(
    `${values['dry-run'] ? 'Would remove' : 'Removed'} ${count} unused message(s) from ${relative(process.cwd(), catalog)}\n`,
  );
}
for (const catalog of orphans.sort((a, b) => a.localeCompare(b))) {
  if (!values['dry-run']) unlinkSync(catalog);
  process.stdout.write(`${values['dry-run'] ? 'Would remove' : 'Removed'} ${relative(process.cwd(), catalog)}\n`);
}
process.stdout.write(
  `${updates.reduce((total, update) => total + update.count, 0)} unused message(s) ${values['dry-run'] ? 'found' : 'removed'}.\n`,
);
process.stdout.write(`${orphans.length} orphan PO file(s) ${values['dry-run'] ? 'found' : 'removed'}.\n`);
