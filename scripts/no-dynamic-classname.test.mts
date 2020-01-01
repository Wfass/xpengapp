import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'apps/mobile');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (name.endsWith('.tsx') || name.endsWith('.ts')) out.push(full);
  }
  return out;
}

function uiFiles(): string[] {
  return [...walk(join(APP_DIR, 'src/ui')), join(APP_DIR, 'App.tsx')];
}

/**
 * 提取 `className={...}` 花括号内的表达式。任何含 `?`（条件）或 `${`（模板插值）
 * 的表达式都会在运行时生成新的 class 字符串，触发 NativeWind 重新解析。
 */
function dynamicClassNameExpressions(source: string): string[] {
  const found: string[] = [];
  const marker = 'className={';
  let index = source.indexOf(marker);
  while (index >= 0) {
    let depth = 1;
    let cursor = index + marker.length;
    while (cursor < source.length && depth > 0) {
      if (source[cursor] === '{') depth += 1;
      else if (source[cursor] === '}') depth -= 1;
      cursor += 1;
    }
    const expr = source.slice(index + marker.length, cursor - 1);
    const trimmed = expr.trim();
    // 允许：字符串字面量、无插值模板、以及把静态 className 原样透传。
    const allowed =
      /^(['"])[^'"]*\1$/.test(trimmed) ||
      (/^`[^`]*`$/.test(trimmed) && !trimmed.includes('${')) ||
      trimmed === 'className';
    if (!allowed) {
      found.push(expr.replace(/\s+/g, ' ').trim().slice(0, 140));
    }
    index = source.indexOf(marker, cursor);
  }
  return found;
}

test('no runtime-conditional or interpolated className in src/ui or App.tsx', () => {
  const offenders: string[] = [];
  for (const file of uiFiles()) {
    const source = readFileSync(file, 'utf8');
    for (const expr of dynamicClassNameExpressions(source)) {
      offenders.push(`${file.split('apps/mobile/')[1]}: ${expr}`);
    }
  }
  assert.deepEqual(offenders, [], `动态 className 会把 NativeWind 拖进重解析：\n${offenders.join('\n')}`);
});
