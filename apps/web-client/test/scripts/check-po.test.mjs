import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const checker = join(projectRoot, 'scripts/check-po.mjs');

function po(origin, id, translation) {
  return `msgid ""\nmsgstr ""\n"Language: zh-HK\\n"\n\n#: ${origin}\nmsgid "${id}"\nmsgstr "${translation}"\n`;
}

function run(root) {
  return spawnSync(process.execPath, [checker, '--locales', root], { encoding: 'utf8' });
}

await test('PO consistency checker reports cross-catalog conflicts and origin warnings', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lingui po check '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'zh-HK', 'components'), { recursive: true });
  writeFileSync(join(root, 'zh-HK/components/first.po'), po('src/components/First.tsx', 'cancel-id', '取消'));
  writeFileSync(join(root, 'zh-HK/components/second.po'), po('src/components/Second.tsx', 'cancel-id', '關閉'));
  const result = run(root);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /differing translations/);
  assert.match(result.stderr, /First\.tsx/);
  assert.match(result.stderr, /Second\.tsx/);
  assert.match(result.stderr, /warning:.*context-free runtime ID/);
});

await test('PO consistency checker warns for reused context-free messages without failing', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lingui po warning '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'zh-HK'), { recursive: true });
  writeFileSync(join(root, 'zh-HK/first.po'), po('src/One.tsx', 'save-id', '儲存'));
  writeFileSync(join(root, 'zh-HK/second.po'), po('src/Two.tsx', 'save-id', '儲存'));
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /warning:.*context-free runtime ID/);
});

await test('contexts distinguish identical English and obsolete entries do not conflict', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lingui po contexts '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'zh-HK'), { recursive: true });
  writeFileSync(
    join(root, 'zh-HK/first.po'),
    po('src/One.tsx', 'Open', '開啟').replace('msgid "Open"', 'msgctxt "record action"\nmsgid "Open"'),
  );
  writeFileSync(
    join(root, 'zh-HK/second.po'),
    po('src/Two.tsx', 'Open', '未處理').replace('msgid "Open"', 'msgctxt "alert status"\nmsgid "Open"') +
      '\n#~ msgid "Open"\n#~ msgstr "舊譯"\n',
  );
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
});

await test('explicit IDs with different source English fail across catalogs', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lingui po explicit '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'en'), { recursive: true });
  const explicit = (origin, message) =>
    po(origin, 'shared.id', message).replace('#: ', '#. js-lingui-explicit-id\n#: ');
  writeFileSync(join(root, 'en/first.po'), explicit('src/One.tsx', 'Save'));
  writeFileSync(join(root, 'en/second.po'), explicit('src/Two.tsx', 'Cancel'));
  const result = run(root);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /shared\.id has differing translations/);
});
