import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickCommandId, type QuickState } from '../apps/mobile/src/ui/quick-dispatch.ts';

const base: QuickState = {
  locked: true,
  tailgateOpen: false,
  sentinelOn: false,
  hvacOn: false,
};

test('AC quick key toggles on and off with current hvac state', () => {
  assert.equal(quickCommandId('acOn', { ...base, hvacOn: false }), 'hvac.on');
  assert.equal(quickCommandId('acOn', { ...base, hvacOn: true }), 'hvac.off');
});

test('lock, tailgate and sentinel flip direction with state', () => {
  assert.equal(quickCommandId('doorLock', { ...base, locked: true }), 'door.unlock');
  assert.equal(quickCommandId('doorLock', { ...base, locked: false }), 'door.lock');
  assert.equal(quickCommandId('tailgateOpen', { ...base, tailgateOpen: true }), 'trunk.close');
  assert.equal(quickCommandId('tailgateOpen', { ...base, tailgateOpen: false }), 'trunk.open');
  assert.equal(quickCommandId('sentinelOn', { ...base, sentinelOn: true }), 'sentinel.off');
  assert.equal(quickCommandId('sentinelOn', { ...base, sentinelOn: false }), 'sentinel.on');
});

test('temp park and static commands map to their real ids', () => {
  assert.equal(quickCommandId('tempPark', base), 'temp.park');
  assert.equal(quickCommandId('flash', base), 'light.flash');
  assert.equal(quickCommandId('horn', base), 'light.horn');
});
