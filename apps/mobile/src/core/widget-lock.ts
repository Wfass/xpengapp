/**
 * 组件上「中控锁」这一格该发哪条指令：纯函数，便于单测。
 *
 * 这一格是切换键（已锁就解锁、未锁就锁止），方向完全取决于当前锁状态。旧实现
 * 把「没有状态」当成「未锁」，冷启动时点一下会把已经解锁的车又锁上（或反过来），
 * 是实打实的误操作。所以三种来源按可信度排序，且**都不可信时必须返回 null**，
 * 由调用方给出「未获取到锁状态，请先刷新」——宁可让用户多点一次，也不盲发。
 *
 * 1. 内存里的实时状态（MQTT 刚推过）；
 * 2. 现场读一次（调用方负责，读完再传进来）；
 * 3. 落盘快照，且只在未过期时采信（车可能被别人开走或手动上过锁）。
 *
 * 取值判定一律**严格等于 0 或 1**：`driver_door_lock_st` 实测还会出现 `-1`（未同步）
 * 这类非 0/1 的值，`!== 1` 之类的写法会把它们当成「已解锁」，等于在不知道方向时
 * 盲发一条锁车指令。
 *
 * 同一套严格口径也用于写快照：`triState()` 把 `driver_door_lock_st` / `hvac_on`
 * 这类开关量归一成 `1 / 0 / -1`，组件据此区分「关」与「不知道」。
 */
export type LockDirection = 'lock' | 'unlock';

/**
 * 快照里的锁状态最多采信多久。
 *
 * 取 10 分钟：足够覆盖「刚从车旁走开又回来点组件」这种最常见的冷启动场景，又不至于
 * 拿几小时前的状态去决定解锁。
 */
export const LOCK_SNAPSHOT_TTL_MS = 10 * 60_000;

/**
 * 三态归一：`1` 开/已锁、`0` 关/已解锁、`-1` 未知。
 *
 * `driver_door_lock_st` 与 `hvac_on` 实测都会出现 `-1` 与其它非 0/1 值。旧写法
 * `typeof v === 'number' ? (v === 1 ? 1 : 0) : -1` 会把 `-1` / `2` / `NaN` 全读成 0，
 * 组件于是把「不知道」画成确定状态——锁那一格甚至会因此不再亮红。
 */
export function triState(value: unknown): 1 | 0 | -1 {
  if (value === 1) return 1;
  if (value === 0) return 0;
  return -1;
}

export interface LockSnapshotFields {
  lockState?: unknown;
  updatedAt?: unknown;
}

/**
 * @param lockSt   实时状态里的 `driver_door_lock_st`（严格 1 已锁 / 0 已解锁，其余一律未知）
 * @param snapshot 落盘快照里的锁字段
 * @param now      当前时间戳（毫秒），由调用方传入，便于测试
 */
export function lockDirection(
  lockSt: unknown,
  snapshot: LockSnapshotFields | null,
  now: number,
): LockDirection | null {
  if (lockSt === 1) return 'unlock';
  if (lockSt === 0) return 'lock';

  const state = snapshot?.lockState;
  const updatedAt = snapshot?.updatedAt;
  // 没有可信时间戳的快照一律不采信：`updatedAt` 缺失、为 0、为负、NaN 或非数字时，
  // 「多久以前」根本无从判断，拿它决定解锁等于赌。
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || updatedAt <= 0) return null;
  if (!Number.isFinite(now)) return null;
  if (now - updatedAt > LOCK_SNAPSHOT_TTL_MS) return null;

  if (state === 1) return 'unlock';
  if (state === 0) return 'lock';
  return null;
}
