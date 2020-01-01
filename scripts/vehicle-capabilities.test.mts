import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availableQuickCommands,
  quickCommandsForVehicle,
  unavailableQuickCommands,
  vehicleCapabilities,
} from '../apps/mobile/src/core/vehicle-capabilities.ts';
import type { VehicleStatus } from '../packages/protocol/src/vehicles.ts';

/** 老 P7 实测下发的车况：没有遮阳帘位置、太阳能天幕和胎压。 */
const P7_STATUS = {
  instant: {
    window: { front_left_window_position: 0 },
    door: { driver_door_lock_st: 1 },
  },
} as unknown as VehicleStatus;

const P5_STATUS = {
  instant: {
    window: { sky_sun_shade_position: 50 },
    solarRoof: { solarWorkStatus: 1 },
    tpms: { tpms_pressure_fl: 2500 },
  },
} as unknown as VehicleStatus;

test('capabilities come from the vehicle code and the fields the car actually reports', () => {
  const p7 = vehicleCapabilities({ vehicleTypeCode: 'ZZ' }, P7_STATUS);
  assert.deepEqual(p7, { bleKey: false, shade: false, solarRoof: false, tpms: false, p7: false });
  const p5 = vehicleCapabilities({ vehicleTypeCode: 'DF' }, P5_STATUS);
  assert.deepEqual(p5, { bleKey: true, shade: true, solarRoof: true, tpms: true, p7: false });
  // 车况还没到时按「读不到」处理，不凭车型猜测。
  assert.equal(vehicleCapabilities({ vehicleTypeCode: 'DF' }, null).shade, false);
});

test('P7 hides tailgate and shade commands and fills the freed slot', () => {
  const caps = vehicleCapabilities({ vehicleTypeCode: 'ED' }, P7_STATUS);
  assert.deepEqual(unavailableQuickCommands(caps), ['tailgateOpen', 'shadeOpen', 'shadeClose']);
  const fixed = quickCommandsForVehicle(
    ['doorLock', 'acOn', 'tailgateOpen', 'shadeOpen'],
    caps,
  );
  assert.equal(fixed.length, 4);
  assert.equal(new Set(fixed).size, 4);
  assert.ok(!fixed.includes('tailgateOpen') && !fixed.includes('shadeOpen'));
  for (const id of fixed) assert.ok(availableQuickCommands(caps).includes(id));
});

test('a supported vehicle keeps the configured slots unchanged', () => {
  const caps = vehicleCapabilities({ vehicleTypeCode: 'DF' }, P5_STATUS);
  const ids = ['doorLock', 'acOn', 'tailgateOpen', 'shadeOpen' as const];
  assert.deepEqual(quickCommandsForVehicle(ids, caps), ids);
});
