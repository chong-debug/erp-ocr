#!/usr/bin/env node
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { formatter } from '@lingui/format-po';

const { values } = parseArgs({
  options: {
    locales: { type: 'string', short: 'l', default: 'locales' },
    'source-locale': { type: 'string', default: 'en' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  process.stdout.write('Usage: node scripts/check-po.mjs [--locales <directory>] [--source-locale <locale>]\n');
  process.exit(0);
}

const root = resolve(values.locales);
const poFormatter = formatter({ origins: true, lineNumbers: false });
const parse = (contents) => poFormatter.parse(contents);
const errors = new Set();
const warnings = new Set();
const catalogs = new Map();

for (const locale of readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory())) {
  const entries = [];
  const files = readdirSync(join(root, locale.name), { recursive: true })
    .filter((file) => file.endsWith('.po'))
    .sort((a, b) => a.localeCompare(b));
  for (const file of files) {
    const path = join(locale.name, file);
    const messages = parse(readFileSync(join(root, path), 'utf8'));
    for (const [id, message] of Object.entries(messages)) {
      if (message.obsolete) continue;
      entries.push({ id, path, ...message });
    }
  }
  catalogs.set(locale.name, entries);
}

for (const [locale, entries] of catalogs) {
  const byId = Map.groupBy(entries, (entry) => entry.id);
  for (const [id, messages] of byId) {
    const translations = new Map();
    for (const entry of messages) {
      if (!entry.translation) continue;
      const paths = translations.get(entry.translation) ?? new Set();
      paths.add(entry.path);
      translations.set(entry.translation, paths);
    }
    if (translations.size > 1) {
      errors.add(
        `${locale}: runtime ID ${id} has differing translations: ${[...translations].map(([value, paths]) => `${JSON.stringify(value)} (${[...paths].join(', ')})`).join('; ')}`,
      );
    }
    const origins = new Set(
      messages.filter((entry) => !entry.context).flatMap((entry) => entry.origin?.map(([path]) => path) ?? []),
    );
    if (origins.size > 1 && (locale === values['source-locale'] || !catalogs.has(values['source-locale']))) {
      const source = messages[0].message || messages[0].translation || id;
      warnings.add(
        `${locale}: context-free runtime ID ${id} (${JSON.stringify(source)}) appears in ${[...origins].sort((a, b) => a.localeCompare(b)).join(', ')}`,
      );
    }
  }
}

for (const warning of [...warnings].sort((a, b) => a.localeCompare(b))) process.stderr.write(`warning: ${warning}\n`);
for (const error of [...errors].sort((a, b) => a.localeCompare(b))) process.stderr.write(`error: ${error}\n`);
process.exitCode = errors.size ? 1 : 0;
