import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatter } from '@lingui/format-po';

const cli = fileURLToPath(new URL('../../scripts/clean-po.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'po cleanup '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sources = join(root, 'source files');
  const locales = join(root, 'translations');
  mkdirSync(sources);
  mkdirSync(locales);
  const write = (path, text) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    return path;
  };
  const source = (path, text) => write(join(sources, path), text);
  const catalog = (locale, path) =>
    write(
      join(locales, locale, `${path}.po`),
      `msgid ""\nmsgstr ""\n"Language: ${locale}\\n"\n\n#. js-lingui-explicit-id\nmsgid "keep"\nmsgstr "translation for ${locale}/${path}"\n`,
    );
  const run = (...args) =>
    spawnSync(process.execPath, [cli, '--sources', sources, '--locales', locales, ...args], { encoding: 'utf8' });
  return { sources, locales, source, catalog, run };
}

await test('cleanup removes deleted and non-message owners in every locale; dry-run is read-only', (t) => {
  const { source, catalog, run } = fixture(t);
  source(
    'pages/Alive.tsx',
    'import { Trans } from "@lingui/react/macro"; export const Alive = () => <Trans id="keep">Keep</Trans>;',
  );
  source(
    'utils/labels.ts',
    'import { msg } from "@lingui/core/macro"; export const label = msg({id: "keep", message: "Keep"});',
  );
  source('pages/Former.tsx', "import { useLingui } from '@lingui/react';");
  const keep = [];
  const remove = [];
  for (const locale of ['en', 'zh', 'fr']) {
    keep.push(catalog(locale, 'pages/Alive.tsx'), catalog(locale, 'utils/labels.ts'));
    remove.push(catalog(locale, 'pages/Deleted.tsx'), catalog(locale, 'pages/Former.tsx'));
  }
  const contents = new Map(keep.map((file) => [file, readFileSync(file, 'utf8')]));
  const preview = run('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /6 orphan PO file\(s\) found/);
  for (const file of [...keep, ...remove]) assert.ok(existsSync(file));
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const file of remove) assert.equal(existsSync(file), false);
  for (const [file, text] of contents) assert.equal(readFileSync(file, 'utf8'), text);
  const repeated = run();
  assert.equal(repeated.status, 0, repeated.stderr);
  assert.match(repeated.stdout, /0 orphan PO file\(s\) removed/);
});

await test('cleanup preserves unmapped catalogs, non-PO files and symlink targets', (t) => {
  const { locales, catalog, run } = fixture(t);
  const aggregate = catalog('en', 'messages');
  const notes = join(locales, 'en', 'notes.txt');
  writeFileSync(notes, 'catalog notes');
  const outside = join(locales, '..', 'outside.txt');
  writeFileSync(outside, 'keep me');
  const link = join(locales, 'en', 'Link.tsx.po');
  symlinkSync(outside, link);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(aggregate));
  assert.equal(readFileSync(notes, 'utf8'), 'catalog notes');
  assert.ok(existsSync(link));
  assert.equal(readFileSync(outside, 'utf8'), 'keep me');
});

await test('cleanup refuses a missing source root before deleting translations', (t) => {
  const { sources, catalog, run } = fixture(t);
  const file = catalog('en', 'pages/Deleted.tsx');
  rmSync(sources, { recursive: true });
  const result = run();
  assert.notEqual(result.status, 0);
  assert.ok(existsSync(file));
});

await test('cleanup prunes unused and obsolete entries without changing active translations or contexts', (t) => {
  const { source, catalog, run } = fixture(t);
  source(
    'pages/Alive.tsx',
    `import {msg} from '@lingui/core/macro';
    export const keep = msg({id: 'keep', message: 'Keep'});
    export const open = msg({message: 'Open', context: 'record action'});
    export const count = msg({message: '{count, plural, one {# item} other {# items}}'});`,
  );
  const po = formatter();
  const before = new Map();
  for (const locale of ['en', 'zh']) {
    const file = catalog(locale, 'pages/Alive.tsx');
    const text =
      readFileSync(file, 'utf8') +
      '\nmsgctxt "record action"\nmsgid "Open"\nmsgstr "開啟"\n\nmsgid "{count, plural, one {# item} other {# items}}"\nmsgstr "{count} 項"\n\n#. js-lingui-explicit-id\nmsgid "unused"\nmsgstr "Unused"\n\n#~ msgid "Old"\n#~ msgstr "舊譯"\n';
    writeFileSync(file, text);
    before.set(file, text);
  }
  const preview = run('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.match(preview.stdout, /Would remove 2 unused message/);
  for (const [file, text] of before) assert.equal(readFileSync(file, 'utf8'), text);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  for (const [file, text] of before) {
    const expected = po.parse(text);
    for (const [id, entry] of Object.entries(expected)) if (id === 'unused' || entry.obsolete) delete expected[id];
    assert.deepEqual(po.parse(readFileSync(file, 'utf8')), expected);
  }
});

await test('cleanup removes an empty catalog even when a macro import remains', (t) => {
  const { source, catalog, run } = fixture(t);
  source('Empty.ts', "import {msg} from '@lingui/core/macro';");
  const file = catalog('en', 'Empty.ts');
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(file), false);
});

await test('failed extraction leaves all catalogs unchanged, including pending orphans', (t) => {
  const { source, catalog, run } = fixture(t);
  source('Broken.ts', "import {msg} from '@lingui/core/macro'; export const broken = ;");
  const files = [catalog('en', 'Broken.ts'), catalog('en', 'Deleted.ts')];
  const before = files.map((file) => readFileSync(file, 'utf8'));
  const result = run();
  assert.notEqual(result.status, 0);
  for (const [index, file] of files.entries()) assert.equal(readFileSync(file, 'utf8'), before[index]);
});
