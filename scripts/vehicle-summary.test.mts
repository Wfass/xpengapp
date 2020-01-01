import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { VehicleStatus } from '../packages/protocol/src/vehicles.ts';
import { chargeGauge, fiveDoorText, windowPercent } from '../apps/mobile/src/ui/vehicle-summary.ts';

function withDoor(door: Record<string, number | undefined>): VehicleStatus {
  return { instant: { door } } as unknown as VehicleStatus;
}

function withWindow(window: Record<string, number | undefined>): VehicleStatus {
  return { instant: { window } } as unknown as VehicleStatus;
}

const CLOSED = {
  driver_door_ajar_st: 0,
  passenger_door_ajar_st: 0,
  rear_left_door_ajar_st: 0,
  rear_right_door_ajar_st: 0,
  trunk_ajar_st: 0,
};

test('five doors all closed reports 全关', () => {
  assert.equal(fiveDoorText(withDoor(CLOSED)), '全关');
});

test('an open tailgate counts as 未全关 (the old bug missed trunk)', () => {
  assert.equal(fiveDoorText(withDoor({ ...CLOSED, trunk_ajar_st: 1 })), '未全关');
});

test('any single door ajar reports 未全关', () => {
  assert.equal(fiveDoorText(withDoor({ ...CLOSED, rear_left_door_ajar_st: 1 })), '未全关');
});

test('missing door data shows — instead of guessing closed', () => {
  assert.equal(fiveDoorText(null), '—');
  assert.equal(fiveDoorText(withDoor({ ...CLOSED, trunk_ajar_st: undefined })), '—');
});

test('window percent averages the four windows', () => {
  const status = withWindow({
    front_left_window_position: 0,
    front_right_window_position: 0,
    rear_left_window_position: 0,
    rear_right_window_position: 100,
  });
  assert.equal(windowPercent(status), '25');
});

test('missing window data shows — instead of a fabricated 0', () => {
  assert.equal(windowPercent(null), '—');
  assert.equal(
    windowPercent(
      withWindow({
        front_left_window_position: 0,
        front_right_window_position: 0,
        rear_left_window_position: 0,
        rear_right_window_position: undefined,
      }),
    ),
    '—',
  );
});

test('charge gauge leaves both fill and limit marker null when data is missing', () => {
  assert.deepEqual(chargeGauge(undefined, undefined), { socPct: null, limitPct: null });
});

test('charge gauge clamps present values and never fabricates 0% for undefined', () => {
  assert.deepEqual(chargeGauge(72, 90), { socPct: 72, limitPct: 90 });
  assert.deepEqual(chargeGauge(undefined, 80), { socPct: null, limitPct: 80 });
  assert.deepEqual(chargeGauge(120, -5), { socPct: 100, limitPct: 0 });
});
