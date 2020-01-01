import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Icon } from '../apps/mobile/src/ui/icons.ts';

const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps/mobile/src/ui');

function collectUiSources(): string[] {
  const files = [join(UI_DIR, 'components.tsx')];
  for (const name of readdirSync(join(UI_DIR, 'screens'))) {
    if (name.endsWith('.tsx')) files.push(join(UI_DIR, 'screens', name));
  }
  return files;
}

/** 收集页面里用到的图标 key：`Icon.xxx` 直接引用与 `icon: 'xxx'` 数据驱动引用。 */
function usedIconKeys(): Map<string, string> {
  const used = new Map<string, string>();
  for (const file of collectUiSources()) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/Icon\.([a-z0-9_]+)/g)) used.set(m[1], file);
    for (const m of src.matchAll(/icon:\s*'([a-z0-9_]+)'/g)) used.set(m[1], file);
  }
  return used;
}

test('every icon key referenced by a screen exists in the Icon map', () => {
  const missing: string[] = [];
  for (const [key, file] of usedIconKeys()) {
    if (!(key in Icon)) missing.push(`${key} (${file.split('/ui/')[1]})`);
  }
  assert.deepEqual(missing, [], `缺失字形：${missing.join(', ')}`);
});

test('Icon map has no undefined glyphs', () => {
  for (const [key, glyph] of Object.entries(Icon)) {
    assert.equal(typeof glyph, 'string', `${key} 不是字符串`);
    assert.ok(glyph.length > 0, `${key} 字形为空`);
  }
});

