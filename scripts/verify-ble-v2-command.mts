import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildV2Command } from '../packages/protocol/src/ble-v2-command.ts';
import { fromHex, toHex } from '../packages/protocol/src/bytes.ts';

// 合成夹具（原实车签名帧已按发布规则剔除）；CRC 曾在 99 条实车抓包上独立复核。
const lock = 'ed118b0084b35f3d09020b30557a9fc4e90e33587da2c7ec11365b80a5caef14395e83a8cdf2173c6186abd0f51a3f6489aed3f81d42678cb1d6fb20456a8fb4d9fe23486d92b7dc01264b7095badf04294e7398bde2072c51769bc0e50a2f54799ec3e80d32577ca1c6eb10355a7fa4c9ee13385d82a7ccf1163b6085aacff4193e6388add2f71c41668bb0d502';

test('V2 preserves signed raw bytes and reproduces historical CRC and lengths', () => {
  const raw = fromHex(lock).slice(10, -1);
  const original = raw.slice();
  assert.equal(toHex(buildV2Command(raw, 2, 2)), lock);
  // messageId is not commandCode and is excluded from the CRC.
  assert.equal(toHex(buildV2Command(raw, 2, 1)), `${lock.slice(0, 18)}01${lock.slice(20)}`);
  assert.deepEqual(raw, original);
});

test('V2 rejects command codes and message IDs that cannot be represented as uint8', () => {
  for (const invalid of [-1, 256, 258, 1.5, NaN, Infinity]) {
    assert.throws(() => buildV2Command(new Uint8Array([1]), invalid, 1), /commandCode/);
    assert.throws(() => buildV2Command(new Uint8Array([1]), 2, invalid), /messageId/);
  }
});

test('V2 accepts opaque material without an XPBKTH parser', () => {
  // Standard CRC-32/ISO-HDLC check value for ASCII 123456789 is cbf43926.
  // With init=0 and xorout=0 the independently tabulated value is 2dfd2d88.
  const raw = fromHex('3132333435363738');
  assert.equal(toHex(buildV2Command(raw, 0x39, 0x7b)),
    'ed111000092dfd2d887b313233343536373839');
});
