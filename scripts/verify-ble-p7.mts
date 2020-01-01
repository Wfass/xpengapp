import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  P7_CMD,
  P7TokenPool,
  buildP7CommandBody,
  chunkP7Command,
  p7CommandCode,
  parseP7CommandBody,
} from '../packages/protocol/src/ble-p7.ts';

/** A real server message from the captured pool: 180 bytes, first four fixed. */
const token = new Uint8Array(180);
token.set([0x03, 0, 0, 0, 0x6d, 0x01]);

test('P7 command body layout matches the captured frame', () => {
  const body = buildP7CommandBody(token, P7_CMD.unlock, 1);
  assert.equal(body.length, 188);
  assert.equal(body[0], 0x00);
  assert.equal(body[1], 0xb5);
  // Header before the token is 7 bytes; the command code follows the token.
  assert.deepEqual([...body.subarray(7, 11)], [0x03, 0, 0, 0]);
  assert.equal(body[187], P7_CMD.unlock);
  const parsed = parseP7CommandBody(body);
  assert.equal(parsed.seq, 1);
  assert.equal(parsed.commandCode, P7_CMD.unlock);
  assert.deepEqual(parsed.token, token);
  // The checksum must equal an independent, table-driven CRC-32 (poly 0xedb88320,
  // init 0, no final xor) over token + command code.
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  let crc = 0;
  for (const byte of [...token, P7_CMD.unlock]) crc = (crc >>> 8) ^ table[(crc ^ byte) & 0xff];
  assert.equal(parsed.crc, crc >>> 0);
});

test('the checksum changes with the command code and not with the sequence number', () => {
  const unlock = buildP7CommandBody(token, P7_CMD.unlock, 1);
  const lock = buildP7CommandBody(token, P7_CMD.lock, 1);
  const again = buildP7CommandBody(token, P7_CMD.unlock, 9);
  assert.notDeepEqual([...unlock.subarray(2, 6)], [...lock.subarray(2, 6)]);
  assert.deepEqual([...unlock.subarray(2, 6)], [...again.subarray(2, 6)]);
});

test('P7 body is split into nine ed records with a length byte each', () => {
  const frames = chunkP7Command(buildP7CommandBody(token, P7_CMD.lock, 2));
  assert.equal(frames.length, 9);
  assert.deepEqual(frames.map((f) => f[1]), [0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99]);
  assert.deepEqual(frames.map((f) => f.length), [24, 24, 24, 24, 24, 24, 24, 24, 23]);
  assert.ok(frames.every((f) => f[0] === 0xed && f[2] === f.length - 3));
});

test('only unlock and lock have P7 command codes', () => {
  assert.equal(p7CommandCode('door.unlock'), 1);
  assert.equal(p7CommandCode('door.lock'), 2);
  assert.equal(p7CommandCode('trunk.open'), undefined);
  assert.equal(p7CommandCode('light.flash'), undefined);
});

test('the token pool consumes each message once and prefers the highest counter', () => {
  const messages = [1, 2, 3].map((counter) => ({ counter, message: token }));
  const pool = new P7TokenPool([2]);
  assert.equal(pool.take(messages).counter, 3);
  assert.equal(pool.take(messages).counter, 1);
  assert.throws(() => pool.take(messages), /没有可用/);
  assert.deepEqual(new P7TokenPool(pool.usedCounters()).usedCounters(), [1, 2, 3]);
});

test('invalid material is rejected before anything is sent', () => {
  assert.throws(() => buildP7CommandBody(new Uint8Array(10), 1, 1), /180/);
  assert.throws(() => buildP7CommandBody(token, 256, 1), /uint8/);
  assert.throws(() => buildP7CommandBody(token, 1, 0), /sequence/);
});
