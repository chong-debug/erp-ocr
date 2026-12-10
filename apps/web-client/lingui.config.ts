import { globSync, readFileSync } from 'node:fs';
import { dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineConfig } from '@lingui/cli';
import { formatter } from '@lingui/format-po';

const rootDir = dirname(fileURLToPath(import.meta.url));
const sourceRoot = `${rootDir}/src`;
const macroImport = /@lingui\/(?:core|react)\/macro/;
const sources = globSync(`${sourceRoot}/**/*.{ts,tsx}`, {
  exclude: [`${sourceRoot}/**/*.d.ts`, `${sourceRoot}/**/*.test.{ts,tsx}`, `${sourceRoot}/routeTree.gen.ts`],
})
  // Skip empty catalogs until Lingui supports this directly.
  // Macro imports mark message owners; consumers of shared descriptors use the regular React hook.
  .filter((source) => macroImport.test(readFileSync(source, 'utf8')))
  .sort((a, b) => a.localeCompare(b));

export default defineConfig({
  rootDir,
  sourceLocale: 'en',
  locales: ['en', 'zh'],
  catalogs: sources.map((source) => ({
    // Keep extensions so adding a TS/TSX sibling never changes an existing catalog's path.
    path: `${rootDir}/locales/{locale}/${relative(sourceRoot, source).split(sep).join('/')}`,
    include: [source],
  })),
  format: formatter({
    origins: true,
    lineNumbers: false,
    // Keep catalogs deterministic by omitting their extraction timestamp.
    customHeaderAttributes: { 'POT-Creation-Date': '' },
  }),
  orderBy: 'messageId',
});
