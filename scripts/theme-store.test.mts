import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThemeStore, resolveScheme } from '../apps/mobile/src/core/theme-store.ts';

function makeStore(initialSystem: 'light' | 'dark' = 'light') {
  let system: 'light' | 'dark' = initialSystem;
  const saved: string[] = [];
  let systemListener: (() => void) | null = null;
  const store = createThemeStore({
    getSystemScheme: () => system,
    loadMode: async () => null,
    saveMode: (mode) => saved.push(mode),
    subscribeSystem: (listener) => {
      systemListener = listener;
      return () => {
        systemListener = null;
      };
    },
  });
  return {
    store,
    saved,
    setSystem(next: 'light' | 'dark') {
      system = next;
      systemListener?.();
    },
  };
}

test('resolveScheme follows system only in system mode', () => {
  assert.equal(resolveScheme('system', 'dark'), 'dark');
  assert.equal(resolveScheme('light', 'dark'), 'light');
  assert.equal(resolveScheme('dark', 'light'), 'dark');
});

test('setMode updates the scheme synchronously and persists', () => {
  const { store, saved } = makeStore('light');
  store.init();
  store.setMode('dark');
  assert.equal(store.getMode(), 'dark');
  assert.equal(store.getScheme(), 'dark');
  assert.deepEqual(saved, ['dark']);
});

test('system appearance changes only affect system mode', () => {
  const { store, setSystem } = makeStore('light');
  store.init();
  setSystem('dark');
  assert.equal(store.getScheme(), 'dark');
  store.setMode('light');
  setSystem('dark');
  assert.equal(store.getScheme(), 'light');
});

test('subscribers are notified once per change', () => {
  const { store } = makeStore('light');
  let calls = 0;
  const unsubscribe = store.subscribe(() => {
    calls += 1;
  });
  store.setMode('dark');
  assert.equal(calls, 1);
  unsubscribe();
  store.setMode('system');
  assert.equal(calls, 1);
});
