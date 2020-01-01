import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOCK_SNAPSHOT_TTL_MS, lockDirection, triState } from '../apps/mobile/src/core/widget-lock.ts';

const NOW = 1_700_000_000_000;

test('live state always decides direction, locked means unlock', () => {
  assert.equal(lockDirection(1, null, NOW), 'unlock');
  assert.equal(lockDirection(0, null, NOW), 'lock');
});

test('live state wins over a stale snapshot that says the opposite', () => {
  const stale = { lockState: 1, updatedAt: NOW - LOCK_SNAPSHOT_TTL_MS * 3 };
  assert.equal(lockDirection(0, stale, NOW), 'lock');
});

test('a fresh snapshot is used when the runtime has no state yet', () => {
  assert.equal(lockDirection(undefined, { lockState: 1, updatedAt: NOW - 1000 }, NOW), 'unlock');
  assert.equal(lockDirection(undefined, { lockState: 0, updatedAt: NOW - 1000 }, NOW), 'lock');
});

test('a snapshot older than the trust window is refused, never guessed', () => {
  const stale = { lockState: 1, updatedAt: NOW - LOCK_SNAPSHOT_TTL_MS - 1 };
  assert.equal(lockDirection(undefined, stale, NOW), null);
});

test('non-0/1 live values are unknown, never a blind lock', () => {
  // driver_door_lock_st 实测会出现 -1（未同步）与其它非 0/1 值；`!== 1` 的写法会把它们
  // 当成「已解锁」直接发锁车指令——那是在不知道方向时瞎猜。
  for (const value of [-1, 2, 7, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined]) {
    assert.equal(lockDirection(value, null, NOW), null, `lockSt=${String(value)} 必须判为未知`);
  }
});

test('a snapshot without a trustworthy timestamp is never trusted', () => {
  const state = { lockState: 0 };
  for (const updatedAt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, '1700000000000', null, undefined]) {
    assert.equal(
      lockDirection(undefined, { ...state, updatedAt }, NOW),
      null,
      `updatedAt=${String(updatedAt)} 必须判为不可信`,
    );
  }
  assert.equal(lockDirection(undefined, state, NOW), null);
});

test('a non-finite clock is refused rather than producing NaN comparisons', () => {
  const fresh = { lockState: 1, updatedAt: NOW - 1000 };
  assert.equal(lockDirection(undefined, fresh, Number.NaN), null);
});

test('unknown snapshot state is refused instead of being read as unlocked', () => {
  assert.equal(lockDirection(undefined, { lockState: -1, updatedAt: NOW }, NOW), null);
  assert.equal(lockDirection(undefined, { updatedAt: NOW }, NOW), null);
  assert.equal(lockDirection(undefined, null, NOW), null);
  assert.equal(lockDirection(undefined, { lockState: 0 }, NOW), null);
});

test('triState writes only 1 / 0 and refuses every other value as unknown', () => {
  assert.equal(triState(1), 1);
  assert.equal(triState(0), 0);
  // driver_door_lock_st / hvac_on 实测会出现 -1（未同步）与其它非 0/1 值。写快照时若把它们
  // 归一成 0，组件会把「不知道」画成「未锁 / 空调关」，锁那一格也就不再亮红。
  for (const value of [-1, 2, 7, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '1', '0', true, null, undefined, {}]) {
    assert.equal(triState(value), -1, `triState(${String(value)}) 必须是未知`);
  }
});
