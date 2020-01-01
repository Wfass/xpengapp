import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canSaveQuickCommands,
  normalizeQuickCommands,
  parseQuickCommands,
} from '../apps/mobile/src/core/quick-commands.ts';

const DEFAULTS = ['doorLock', 'acOn', 'tailgateOpen', 'flash'];

test('falls back to the four designed shortcuts when nothing is stored', () => {
  assert.deepEqual(parseQuickCommands(null), DEFAULTS);
  assert.deepEqual(parseQuickCommands('not json'), DEFAULTS);
  assert.deepEqual(parseQuickCommands('{}'), DEFAULTS);
});

test('keeps only known shortcut ids in stored order and caps at four', () => {
  const saved = JSON.stringify(['flash', 'notAnId', 'windowClose', 'acOn', 'tempPark', 'shadeOpen']);
  assert.deepEqual(parseQuickCommands(saved), ['flash', 'windowClose', 'acOn', 'tempPark']);
});

test('drops the removed remoteUnlock and fills the empty slot with a real default', () => {
  const saved = JSON.stringify(['doorLock', 'remoteUnlock', 'acOn', 'flash']);
  assert.deepEqual(parseQuickCommands(saved), ['doorLock', 'acOn', 'flash', 'tailgateOpen']);
});

test('never returns duplicate or empty slots', () => {
  const saved = JSON.stringify(['flash', 'flash', 'remoteUnlock', 'acOn']);
  assert.deepEqual(parseQuickCommands(saved), ['flash', 'acOn', 'doorLock', 'tailgateOpen']);
});

test('save validation requires exactly four unique known commands', () => {
  assert.equal(canSaveQuickCommands(['doorLock', 'acOn', 'flash', 'horn']), true);
  assert.equal(canSaveQuickCommands(['doorLock', 'acOn', 'flash']), false);
  assert.equal(canSaveQuickCommands(['doorLock', 'doorLock', 'flash', 'horn']), false);
  assert.equal(canSaveQuickCommands(['doorLock', 'acOn', 'flash', 'remoteUnlock']), false);
});

test('normalizing a draft matches what startup loading would produce', () => {
  const draft = ['flash', 'flash', 'acOn', 'remoteUnlock' as never];
  assert.deepEqual(normalizeQuickCommands(draft), parseQuickCommands(JSON.stringify(draft)));
});
