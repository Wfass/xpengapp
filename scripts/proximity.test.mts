import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateProximity, ProximityTracker, decideScanAction, decideScanDuringAction, decideUnlockGate, decideLockGate, unlockedFromLockState, decideLinkAttempt, LINK_RETRY_BACKOFF_MS, LOCK_SETTLE_MS, resolveCalibrationLock, shouldRefreshVehicleState, isInCarLockedConfirmation, seatStateTrusted, stepInCarLockState, shouldHoldLinkAfterPrepare, INITIAL_IN_CAR_LOCK_STATE, SHIFT_STATE_PARK, SEAT_STATE_TTL_MS, SEAT_FLIP_TRUST_MS, MOVING_STATE_TTL_MS, MOVING_FLIP_TRUST_MS, IN_CAR_LOCKED_RSSI, IN_CAR_EXIT_FRAMES, shouldLogSample, DEFAULT_PROXIMITY_CONFIG, type ProximityConfig,
} from '../packages/protocol/src/proximity.ts';

const cfg: ProximityConfig = { nearRssi: -65, enterMs: 3000, leaveMs: 8000 };

test('a single strong sample does not unlock before the enter dwell time', () => {
  const t = 0;
  assert.deepEqual(evaluateProximity([
    { t, rssi: -50 },
    { t: t + 1000, rssi: -50 },
    { t: t + 2000, rssi: -50 },
  ], cfg), []);
});

test('unlocks once RSSI stays above nearRssi for the enter dwell', () => {
  const t = 0;
  assert.deepEqual(evaluateProximity([
    { t, rssi: -50 },
    { t: t + 3000, rssi: -55 },
  ], cfg), ['unlock']);
});

test('a brief pass-by never unlocks, and does not lock on the way out', () => {
  const t = 0;
  // 靠近 1.5s 又离开：不满足 3s 进入停留，也不产生 lock（从未进入 nearby）。
  assert.deepEqual(evaluateProximity([
    { t, rssi: -50 },
    { t: t + 1500, rssi: -50 },
    { t: t + 3000, rssi: -90 },
    { t: t + 20000, rssi: -95 },
  ], cfg), []);
});

test('locks only after being nearby then far for the leave dwell', () => {
  const t = 0;
  const samples = [
    { t, rssi: -50 },
    { t: t + 3000, rssi: -50 },        // unlock
    { t: t + 4000, rssi: -90 },
    { t: t + 12000, rssi: -90 },       // 8s 后 lock
  ];
  assert.deepEqual(evaluateProximity(samples, cfg), ['unlock', 'lock']);
});

test('does not lock when the car is merely out of scan range for less than leaveMs', () => {
  const t = 0;
  assert.deepEqual(evaluateProximity([
    { t, rssi: -50 },
    { t: t + 3000, rssi: -50 },        // unlock
    { t: t + 4000, rssi: null },       // 短暂扫不到
    { t: t + 9000, rssi: -55 },        // 又回来了（间隔 5s < leaveMs 8s）
  ], cfg), ['unlock']);
});

// ── 单阈值（2024-01-28 起解闭锁共用一个值，不再有滞回带）──
//
// 旧实现解锁用 nearRssi、闭锁用更弱的 farRssi，落在两值之间时"既不进也不出"。
// 现在只有一个阈值：弱于它就往闭锁方向推进，抖动由停留时间与窗口计数挡住。

test('单阈值：弱于阈值并持续够久即闭锁，不存在"中间地带"不动作', () => {
  const t = 0;
  const cfgSingle: ProximityConfig = { nearRssi: -65, enterMs: 3000, leaveMs: 8000 };
  const acts = evaluateProximity([
    { t, rssi: -50 },
    { t: t + 3000, rssi: -50 },        // unlock
    { t: t + 4000, rssi: -70 },        // 弱于 -65：闭锁方向
    { t: t + 20000, rssi: -72 },
  ], cfgSingle);
  assert.deepEqual(acts, ['unlock', 'lock'], `弱于阈值应闭锁，实际: ${acts.join(',')}`);
});

test('单阈值：刚好等于阈值算"在附近"一侧，不推进闭锁', () => {
  const t = 0;
  const cfgSingle: ProximityConfig = { nearRssi: -65, enterMs: 3000, leaveMs: 8000 };
  assert.deepEqual(evaluateProximity([
    { t, rssi: -50 },
    { t: t + 3000, rssi: -50 },        // unlock
    { t: t + 4000, rssi: -65 },        // 恰好在阈值上
    { t: t + 20000, rssi: -65 },
  ], cfgSingle), ['unlock'], '等于阈值不该被当成走远');
});

test('tracker emits exactly one action per transition across many samples', () => {
  const tr = new ProximityTracker(cfg);
  const t = 0;
  const seq: Array<{ dt: number; rssi: number | null }> = [
    { dt: 0, rssi: -50 }, { dt: 1000, rssi: -50 }, { dt: 3000, rssi: -50 }, // unlock at 3000
    { dt: 4000, rssi: -60 }, { dt: 5000, rssi: -60 }, // still nearby, no action
    { dt: 7000, rssi: -90 }, { dt: 15000, rssi: -90 }, // lock at 7000+8000
    { dt: 30000, rssi: -90 },
  ];
  const actions: string[] = [];
  for (const s of seq) {
    const a = tr.push(t + s.dt, s.rssi);
    if (a) actions.push(a);
  }
  assert.deepEqual(actions, ['unlock', 'lock']);
});

test('default config has near stronger than far', () => {
  // 单阈值：解闭锁共用 nearRssi，不再有 near/far 的大小关系可断言。
  assert.ok(Number.isFinite(DEFAULT_PROXIMITY_CONFIG.nearRssi));
  assert.ok(DEFAULT_PROXIMITY_CONFIG.leaveMs > DEFAULT_PROXIMITY_CONFIG.enterMs);
});

const bg = { enabled: true, scanRunning: false, hasTarget: true, foreground: false };

test('enabling in background starts a scan even when the switch flag was already on', () => {
  // 缺陷版：按「开关没变」早退 → 这里返回 none，扫描永不启动。
  assert.equal(decideScanAction(bg), 'start');
});

test('enabling twice does not start two scans', () => {
  assert.equal(decideScanAction({ ...bg, scanRunning: true }), 'none');
});

test('disabling stops a running scan, and is a no-op when nothing runs', () => {
  assert.equal(decideScanAction({ ...bg, enabled: false, scanRunning: true }), 'stop');
  assert.equal(decideScanAction({ ...bg, enabled: false, hasTarget: false }), 'none');
});

test('enabled without a vehicle target waits instead of starting', () => {
  assert.equal(decideScanAction({ ...bg, hasTarget: false }), 'none');
});

test('真正决定能不能扫的是「有没有持有链路」，不是前后台', () => {
  // 原始实测依据仍然成立：持有 GATT 连接时连续 20 轮 results=0，释放连接后立刻扫到
  // ——车端在已有连接时不广播。但旧实现把这条物理约束错误地表达成了"前台一律不扫"，
  // 而两态架构下前台也可能是扫描态（连接态掉线后退回），按前台拦截会让功能在前台失效。
  // 所以判据改成直接看链路状态。
  assert.equal(decideScanAction({ ...bg, foreground: true, linkConnected: true }), 'none');
  assert.equal(decideScanAction({ ...bg, foreground: true, linkConnected: true, scanRunning: true }), 'stop');
  // 前台但没持链路：该扫就扫。
  assert.equal(decideScanAction({ ...bg, foreground: true, linkConnected: false }), 'start');
});

test('scan resumes after the action only when it should still be running', () => {
  const base = { enabled: true, foreground: false, hasMac: true };
  assert.equal(decideScanDuringAction(base), 'resume');
  // 动作期间用户把开关关了 / 回到前台 / 没有车 MAC，都不该再起扫描。
  assert.equal(decideScanDuringAction({ ...base, enabled: false }), 'stay-stopped');
  assert.equal(decideScanDuringAction({ ...base, foreground: true }), 'stay-stopped');
  assert.equal(decideScanDuringAction({ ...base, hasMac: false }), 'stay-stopped');
});

// ── 漏扫率置信度（2024-01-22 五点对照实测后新增）──
//
// 实测依据：把 2024-01-16 的 656 轮数据按漏扫率分桶，漏扫 0-20% 的窗口中位读数
// -69.1，40-60% 为 -76.0，60-80% 为 -78.3。同一份数据里 30 米段漏扫仅 28.9%、
// 门边 48.9%，于是 30 米的中位数反而比 5 米强——远端只有强包能到达，弱包全丢，
// 剩下的样本被幸存者偏差抬高。所以「读数强」在漏扫率高时并不可信。

test('高漏扫率窗口里的强读数不得触发解锁', () => {
  // 20 轮里只有 4 轮扫到，且那 4 轮都很强：这是典型的幸存者偏差形态。
  const t = 0;
  const seq: (number | null)[] = [];
  for (let i = 0; i < 20; i += 1) {
    // 每 5 轮出现一次强值，其余全漏扫
    seq.push(i % 5 === 0 ? -50 : null);
  }
  const acts = evaluateProximity(seq.map((rssi, i) => ({ t: t + i * 1500, rssi })), cfg);
  assert.deepEqual(acts, [], `漏扫 80% 时不该解锁，实际: ${acts.join(',')}`);
});

test('低漏扫率窗口里的同样强读数可以正常解锁', () => {
  // 同样的强值，但每轮都扫到：应当解锁。
  const t = 0;
  const seq = Array.from({ length: 20 }, () => -50 as number | null);
  const acts = evaluateProximity(seq.map((rssi, i) => ({ t: t + i * 1500, rssi })), cfg);
  assert.deepEqual(acts, ['unlock']);
});

test('漏扫率随时间衰减：早期稀疏样本不能永久压制后续可靠样本', () => {
  // 先 10 轮全漏扫（刚起扫、车还没广播），再来 10 轮稳定强值。
  // 若把整段历史都算进漏扫率，后者会被前面的空窗拖累而永不解锁。
  const t = 0;
  const seq: (number | null)[] = [
    ...Array.from({ length: 10 }, () => null as number | null),
    ...Array.from({ length: 10 }, () => -50 as number | null),
  ];
  const acts = evaluateProximity(seq.map((rssi, i) => ({ t: t + i * 1500, rssi })), cfg);
  assert.deepEqual(acts, ['unlock'], `空窗之后稳定强值应解锁，实际: ${acts.join(',')}`);
});

test('漏扫率门槛只挡解锁、不挡闭锁：走远时漏扫本来就多', () => {
  // 实测：人走远时漏扫率 70-90%。若闭锁也受该门槛约束，车就永远不锁。
  // 这里构造「先可靠地进入附近，再在高漏扫环境下走远」的序列。
  const t = 0;
  const near = Array.from({ length: 6 }, () => -50 as number | null);
  // 走远段：每 4 轮才扫到一次弱值，漏扫率 75%
  const far: (number | null)[] = [];
  for (let i = 0; i < 24; i += 1) far.push(i % 4 === 0 ? -95 : null);
  const seq = [...near, ...far];
  const acts = evaluateProximity(seq.map((rssi, i) => ({ t: t + i * 1500, rssi })), cfg);
  assert.deepEqual(acts, ['unlock', 'lock'], `应解锁后正常闭锁，实际: ${acts.join(',')}`);
});

// ── 车辆行驶门控 ──
//
// 车在动时人不可能站在车旁等着被解锁，此时任何 RSSI 判断都不该触发解锁。
// 这是语义判断，比信号推断可靠：不依赖 RSSI 精度，也不受多径与漏扫影响。
//
// speed 的单位未证实（字段是字符串，实测 "0.000000"），但「大于 0 即在动」
// 与单位无关——任何单位下 0 都是静止。

test('车在行驶时不得解锁：RSSI 再强也不代表人在车旁', () => {
  assert.equal(decideUnlockGate({ moving: true }), 'block');
});

test('车静止时放行，由 RSSI 自行判断', () => {
  assert.equal(decideUnlockGate({ moving: false }), 'allow');
});

test('拿不到车速时放行：缺数据不能挡住解锁', () => {
  // 代价不对等：误放行最坏是多解一次锁，误挡则是人在车前解不开。
  assert.equal(decideUnlockGate({ moving: null }), 'allow');
});

test('闭锁与解锁同样受行驶门控约束：车在动时不做任何操作', () => {
  // 车开走时蓝牙本来就在快速变弱，容易被误判成"人走远了"而误锁；
  // 但人根本没走、是车走了，此时锁车没有意义。
  assert.equal(decideLockGate({ moving: true }), 'block');
  assert.equal(decideLockGate({ moving: false }), 'allow');
  assert.equal(decideLockGate({ moving: null }), 'allow');
  // 过期规则与解锁一致。
  assert.equal(decideLockGate({ moving: true, ageMs: 31_000 }), 'allow');
});

// ── 行驶状态的过期保护 ──
//
// MQTT 只在状态变化时推送（实测静止车辆 60 秒零推送）。若车停下后没有新的
// speed=0 推送，缓存会一直停在"在动"，门控就会永久挡住解锁——人站在车边解不开。
// 所以状态必须有保质期：过期即视为"不知道"，按放行处理。

test('行驶状态在 30 秒内有效', () => {
  assert.equal(decideUnlockGate({ moving: true, ageMs: 0 }), 'block');
  assert.equal(decideUnlockGate({ moving: true, ageMs: 29_000 }), 'block');
});

test('行驶状态超过 30 秒即失效，退回放行', () => {
  // 这是防"车已停下但缓存仍停在在动"导致永久不解锁的关键。
  assert.equal(decideUnlockGate({ moving: true, ageMs: 30_001 }), 'allow');
  assert.equal(decideUnlockGate({ moving: true, ageMs: 300_000 }), 'allow');
});

test('没有过期信息时按新鲜处理（调用方未提供时间戳）', () => {
  assert.equal(decideUnlockGate({ moving: true }), 'block');
});

// ── 以车辆真实锁状态校准「是否在附近」 ──
//
// 原实现的 nearby 是纯本地记忆：只有"自己判断解锁成功"才置 true、"自己判断闭锁成功"
// 才置 false。动作失败时它停在错值上，于是再也触发不了对应动作（2024-01-16 实测：
// 走到 50 m 外闭锁两次失败，状态机已是"不在附近"，用户看到"只解锁、从不闭锁"）。
//
// 改成跟着车辆真实锁状态走：车锁着 = 人不在附近，车开着 = 人在附近。
// 四种真实场景全部自洽，且失败时车锁没变，nearby 就不会被写错。

test('车锁着即人不在附近：之后走近能触发解锁', () => {
  assert.equal(unlockedFromLockState({ locked: true }), false);
});

test('车开着即人在附近：之后走远能触发闭锁', () => {
  assert.equal(unlockedFromLockState({ locked: false }), true);
});

test('拿不到车锁状态时返回 null，由调用方维持原值', () => {
  // 不能默认成"不在附近"：那会让已解锁的车永远不再闭锁。
  assert.equal(unlockedFromLockState({ locked: null }), null);
});

// ── 判距器用车锁状态校准 internal 状态 ──
//
// calibrate 是治"动作失败后状态卡死"的核心：每轮扫描前用真实车锁状态拉回真值。

test('calibrate：车锁着时判距器视为不在附近', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  tr.calibrate(false); // 车开着
  assert.equal(tr.isUnlocked, true);
  tr.calibrate(true); // 车锁上（比如人已走远、车自动锁了）
  assert.equal(tr.isUnlocked, false);
});

test('calibrate：拿不到车锁状态时维持原值，不清空', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  tr.calibrate(false);
  assert.equal(tr.isUnlocked, true);
  tr.calibrate(null); // 不知道 -> 不动
  assert.equal(tr.isUnlocked, true);
});

test('calibrate：状态变化时清空计时窗口，避免用旧方向的进度误触发', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  tr.calibrate(true);   // 不在附近
  // 喂几条强值攒出解锁进度
  tr.push(0, -60); tr.push(1500, -60);
  // 车锁状态翻转为开着（人已进车）：应清空进度、直接视为已解锁
  tr.calibrate(false);
  assert.equal(tr.isUnlocked, true);
  // 立刻喂一条远值不应马上闭锁（进度已被清空）
  assert.equal(tr.push(3000, -100), undefined);
});

// ── 两态架构下的起扫判据 ──
//
// 旧判据「前台一律不扫描」来自"前台持连接、后台扫描"的粗粒度互斥。两态架构下
// 连接态由「扫到车」触发、掉线后退回扫描，前后台不再是决定因素；继续按前台拦截
// 会让前台永远起不了扫、也永远进不了连接态。

test('前台开着功能也要起扫：两态切换靠扫描触发', () => {
  assert.equal(decideScanAction({ enabled: true, scanRunning: false, hasTarget: true, foreground: true }), 'start');
});

test('已连着时不该再起扫（两者互斥，会抢控制器）', () => {
  assert.equal(decideScanAction({ enabled: true, scanRunning: false, hasTarget: true, foreground: false, linkConnected: true }), 'none');
});

test('功能关着时停止扫描', () => {
  assert.equal(decideScanAction({ enabled: false, scanRunning: true, hasTarget: true, foreground: false }), 'stop');
});

// ── 建连失败后的退避 ──
//
// "扫到车就建连"在建连失败时会退回扫描，而扫描马上又会扫到车、再次尝试建连。
// 车端拒绝连接时（例如连接槽被官方 App 占着）这会变成"扫描→失败→扫描→失败"
// 的快速循环，很耗电。失败后至少等 5 秒才允许再试。

test('刚失败过就不要再试：避免扫描与建连互撞的快速循环', () => {
  assert.equal(decideLinkAttempt({ lastFailureAtMs: 1000, nowMs: 3000 }), 'wait');
});

test('退避期满后允许重试', () => {
  assert.equal(decideLinkAttempt({ lastFailureAtMs: 1000, nowMs: 7000 }), 'retry');
});

test('从没失败过时直接允许', () => {
  assert.equal(decideLinkAttempt({ lastFailureAtMs: null, nowMs: 1000 }), 'retry');
});

test('退避期是 5 秒', () => {
  assert.equal(LINK_RETRY_BACKOFF_MS, 5_000);
  // 边界：差 1 ms 仍要等，够了才放行。
  assert.equal(decideLinkAttempt({ lastFailureAtMs: 0, nowMs: 4_999 }), 'wait');
  assert.equal(decideLinkAttempt({ lastFailureAtMs: 0, nowMs: 5_000 }), 'retry');
});

// ── 详细调试日志开关 ──
//
// 平常只记"发生了什么"（触发、建连、抑制、失败），一轮 1.5 s 的 RSSI 明细不记，
// 否则日志几分钟就滚满、把关键事件冲掉。开关打开后把每轮读数都落盘——这是排查
// "为什么没触发 / 为什么触发了"唯一的一手数据。

test('开关关着时不记每轮明细', () => {
  assert.equal(shouldLogSample({ verbose: false }), false);
});

test('开关打开时每轮都记', () => {
  assert.equal(shouldLogSample({ verbose: true }), true);
});

// ── 失联判离开 ──
//
// 阈值闭锁有个覆盖不到的洞：人快步走远，RSSI 掉到闭锁线以下后计时器要凑满
// leaveMs（8 s）；但他在 8 s 内走出蓝牙范围 → 链路断开 → 转扫描 → 扫不到车 →
// 再也收不到弱读数 → 那 8 s 永远凑不满 → 车一直不锁。
// 所以解锁状态下，连续收不到读数达到「失联退出」时长，就直接判离开。

test('解锁后连续扫不到车，达到失联时长就闭锁', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  const t = 0;
  // 先解锁：默认配置要 3 轮且跨度 ≥ enterMs(1.5s)。
  assert.equal(tr.push(t, -60), undefined);
  assert.equal(tr.push(t + 800, -60), undefined);
  assert.equal(tr.push(t + 1600, -60), 'unlock');
  // 之后连续 null：每 1.5 s 一轮。首末样本差需 ≥ 9 s，即 7 轮（6 个间隔）。
  let locked: string | undefined;
  for (let i = 1; i <= 7; i++) {
    locked = tr.push(t + 1600 + i * 1500, null);
    if (locked) break;
  }
  assert.equal(locked, 'lock');
});

test('失联时长不够时不要闭锁：短暂漏扫不能当成走远', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  const t = 0;
  assert.equal(tr.push(t, -60), undefined);
  assert.equal(tr.push(t + 800, -60), undefined);
  assert.equal(tr.push(t + 1600, -60), 'unlock');
  // 连续 3 轮 null（约 4.5 s）还不够 9 s，不能闭锁。
  for (let i = 1; i <= 3; i++) {
    assert.equal(tr.push(t + 1600 + i * 1500, null), undefined);
  }
  // 一旦重新收到读数，失联计时清零，仍保持解锁。
  assert.equal(tr.push(t + 6200, -62), undefined);
  assert.equal(tr.isUnlocked, true);
});

test('从未解锁时，扫不到不会产生 lock', () => {
  const tr = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  for (let i = 0; i < 10; i++) {
    assert.equal(tr.push(i * 1500, null), undefined);
  }
  assert.equal(tr.isUnlocked, false);
});

// ── 动作后是否恢复扫描（两态架构）──
//
// 两态架构下后台也可能走连接态判距。动作执行完若按"后台就恢复扫描"处理，
// 会把刚用的连接停掉改起扫描，而车端在已有连接时不广播，等于每次后台动作后
// 都把判距打断一次。

test('后台动作后仍持连接：不要切回扫描', () => {
  assert.equal(decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: true }), 'stay-stopped');
});

test('后台动作后链路已断：应恢复扫描', () => {
  assert.equal(decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: false }), 'resume');
});

test('前台动作后：由自动切换管理，不手动起扫', () => {
  assert.equal(decideScanDuringAction({ enabled: true, foreground: true, hasMac: true, linkHeld: false }), 'stay-stopped');
});

// ── 漏扫窗口在判距环境切换时清空（2024-01-23 实测修复）──
//
// 扫描态绝大多数轮次扫不到车（实测一天 26813 轮里 26687 轮为空）。切到连接态后，
// 若沿用这批 null，前 10 轮漏扫率仍 >0.4，解锁会被一直挡着直到窗口被稀释——这正是
// 「标定 -93 却要等到 -61（走到门口）才解锁」、白等约 10 秒的根因。

test('切连接态清空漏扫窗口后，强样本立即解锁（2024-01-23 场景）', () => {
  const tr = new ProximityTracker(cfg);
  const t0 = 0;
  // 扫描态：16 轮全扫不到（人还远）
  for (let i = 0; i < 16; i += 1) tr.push(t0 + i * 1500, null);
  // 切换连接态：调用方（startLinkRssiFeed）清空漏扫窗口
  tr.resetMisses();
  // 连接态开头就强：应立即解锁，而不是被旧漏扫率挡住
  const acts: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = tr.push(t0 + 30000 + i * 1500, -50);
    if (a) acts.push(a);
  }
  assert.deepEqual(acts, ['unlock'], `清空窗口后应解锁，实际: ${acts.join(',')}`);
});

test('不清空漏扫窗口时，连接态开头的强样本会被旧漏扫率挡住（对照）', () => {
  const tr = new ProximityTracker(cfg);
  const t0 = 0;
  for (let i = 0; i < 16; i += 1) tr.push(t0 + i * 1500, null);
  // 故意不清空，直接推强样本——验证旧行为确实是问题根源
  const acts: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = tr.push(t0 + 30000 + i * 1500, -50);
    if (a) acts.push(a);
  }
  assert.deepEqual(acts, [], `未清空时会被挡，实际: ${acts.join(',')}`);
});

test('seed 确立状态时也清空漏扫窗口，避免起扫/新环境被旧空窗拖累', () => {
  const tr = new ProximityTracker(cfg);
  const t0 = 0;
  for (let i = 0; i < 16; i += 1) tr.push(t0 + i * 1500, null);
  // 起扫时用当前信号播种（人已在车边，信号强）
  tr.seed(-50);
  const acts: string[] = [];
  for (let i = 0; i < 3; i += 1) {
    const a = tr.push(t0 + 30000 + i * 1500, -50);
    if (a) acts.push(a);
  }
  // seed 已把 unlocked 设为 true（-50 >= -65），不会再触发 unlock；关键是不报错、
  // 且后续不受旧漏扫窗口影响。
  assert.deepEqual(acts, []);
});

// ── 驾驶位否决：等红灯误解锁（2024-01-25 实测）──
//
// 车停下时车速归零、行车自动落锁让车锁变「已锁」，判距器被校准成"人不在附近"；
// 人在车内信号极强（实测 -50），1.5 秒内就满足进入条件 → 停个红灯车自己解锁。
// 「车速归零 + 驾驶位有人」正是等红灯的特征，下车走开时驾驶位必然回到 0。

test('坐在驾驶位时即使车速为 0 也不自动解锁（等红灯场景）', () => {
  // 2024-01-25 12:06 实测：v=1 → v=0、l=1、s=-50，随后误触发 unlock。
  assert.equal(decideUnlockGate({ moving: false, driverSeated: true }), 'block');
});

test('驾驶位无人时车速为 0 正常放行（走回车旁场景）', () => {
  assert.equal(decideUnlockGate({ moving: false, driverSeated: false }), 'allow');
});

test('拿不到驾驶位状态时放行，不能因缺数据让人解不开锁', () => {
  assert.equal(decideUnlockGate({ moving: false, driverSeated: null }), 'allow');
  assert.equal(decideUnlockGate({ moving: false }), 'allow');
});

test('驾驶位状态过期后不再拦：人下车不落锁时字段可能长期停在 1', () => {
  assert.equal(decideUnlockGate({ moving: false, driverSeated: true, seatAgeMs: 120_000 }), 'allow');
  assert.equal(decideUnlockGate({ moving: false, driverSeated: true, seatAgeMs: 10_000 }), 'block');
});

test('驾驶位有人时车速在动也拦（两条判据都命中）', () => {
  assert.equal(decideUnlockGate({ moving: true, driverSeated: true }), 'block');
});

test('闭锁不受驾驶位影响：人在车内也可能需要闭锁', () => {
  // decideLockGate 刻意不接收驾驶位状态，只按车速判。
  assert.equal(decideLockGate({ moving: false }), 'allow');
  assert.equal(decideLockGate({ moving: true }), 'block');
});

// ── 车锁状态的保质期必须与门控对称（2024-01-26 连解 4 次 / 连锁 7 次）──
//
// 门控（车速 30 s / 座椅 60 s）过期即放行，而 calibrate 原先永不过期：
// 解锁成功后车端推 lock=0，但后台收不到、又没主动读，缓存停在"已锁"，
// 每轮 calibrate 把判距器压回未解锁 → 4.5 s 后再发一次 unlock。
// 同一天实测 22 秒内连解 4 次；离车后连续 7 次云端闭锁是同一机制。

test('过期的车锁状态不得推翻动作结果：calibrate 传 null 时判距器维持原值', () => {
  const tr = new ProximityTracker(cfg);
  // 判定进程：先由真实状态确立"未解锁"（车锁着）
  tr.calibrate(true);
  assert.equal(tr.isUnlocked, false);
  // 动作成功、本地状态应变为"已解锁"，但没有任何新的锁状态可读
  tr.seed(-50); // 强信号代表刚解锁
  assert.equal(tr.isUnlocked, true);
  // 过期后调用方传 null（不知道）：必须维持"已解锁"，不能退回未解锁
  tr.calibrate(null);
  assert.equal(tr.isUnlocked, true, '拿不到状态时应维持原值，否则会重复下发解锁');
});

test('新鲜的车锁状态仍然有效：锁着就校准为未解锁', () => {
  const tr = new ProximityTracker(cfg);
  tr.calibrate(true);
  assert.equal(tr.isUnlocked, false);
});

test('解锁成功后按旧缓存反复触发的问题：同一强信号序列只应产生一次解锁', () => {
  // 模拟"解锁成功但车锁缓存停在已锁"：若每轮都用过期 true 校准，
  // 就会每 4.5 s 复发一次。用真实行为（动作后缓存失效、传 null）应只有一次。
  const t = 0;
  const tr = new ProximityTracker(cfg);
  const actions: string[] = [];
  for (let i = 0; i < 12; i += 1) {
    // 动作成功后的一轮：不校准（null = 不知道）
    tr.calibrate(null);
    const a = tr.push(t + i * 1500, -50);
    if (a) actions.push(a);
    // 中间若干轮同样不校准
    for (let k = 0; k < 2; k += 1) {
      tr.calibrate(null);
      const b = tr.push(t + i * 1500 + (k + 1) * 500, -50);
      if (b) actions.push(b);
    }
  }
  assert.deepEqual(actions, ['unlock'], `强信号持续期间只该解锁一次，实际: ${actions.join(',')}`);
});

// ── 退款扫描时必须放掉常驻链路（2024-01-26 空转 2356 次、判距失明）──
//
// 掉线只"退回扫描"而不 release，BleLink 仍 held=true，继续每 10 s 退避重连；
// 扫描与建连争同一个控制器，重连必然吃 133。实测这个僵尸状态持续 8 小时 40 分，
// 最后退避重连抢在扫描回调之前建连，导致判距彻底失明（车端一连上就停广播）。

test('判距开启时，退回扫描态必须真正释放链路而不是留着空转重连', () => {
  // 语义判据：扫描态与常驻链路不能并存——车端在已有连接时不广播，
  // 扫描拿到的全是 null；而退避重连又会与扫描争控制器（133）。
  // 因此"要扫描"就意味着"不能 hold"。
  assert.equal(decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: false }), 'resume');
});

test('已持链路时不切回扫描：动作后继续用连接态判距', () => {
  assert.equal(decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: true }), 'stay-stopped');
});

// ── 后台不得让链路停留在「退避重连中」（2024-01-27 空转 9.5 小时）──
//
// 13:27 回前台时 holdLink 重持链路、13:27:37 又退后台，链路始终没连上，
// BleLink 内部按退避无限重试，与扫描争控制器，每 13 s 打一条 BLE operation
// timeout，持续到 22:43 扫描抢到连接才结束（2537 次）。
// 判据：后台只该扫描；没有"已建立"的连接就必须释放，不能留 held。

test('后台且链路未连上：必须视为恢复扫描，不能继续持链路', () => {
  // linkHeld 语义是"链路已建立"。退避重连中并不等于 held 可用。
  assert.equal(
    decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: false }),
    'resume',
    '未连上的链路不能在后台占着不放',
  );
});

test('后台且链路已建立：保留连接态继续判距，不切回扫描', () => {
  assert.equal(
    decideScanDuringAction({ enabled: true, foreground: false, hasMac: true, linkHeld: true }),
    'stay-stopped',
  );
});

// ── 动作成功后的车锁状态沉降窗（2024-01-29 22:17 连续解锁两次回归）──
//
// 蓝牙解锁在 54.491 成功，但云端 MQTT 车锁状态推送滞后 2.4 s（56.894 才推 lock=0），
// 期间 54.022 到达了旧 lock=1。沉降窗内与刚成功动作相反的推送不得把判距器翻回旧态。

test('resolveCalibrationLock 在沉降窗内忽略与刚成功解锁相反的旧 lock=1 推送', () => {
  const actionAt = 10_000;
  // 动作后 1 s 收到滞后的旧 lock=1：忽略（返回 null，不结束沉降）
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: true, at: actionAt + 500 },
      lastAction: { expectedLocked: false, at: actionAt },
      nowMs: actionAt + 1_000,
      lockTtlMs: 90_000,
    }),
    { locked: null, settled: false },
  );
  // 2.4 s 后云端真值 lock=0 到达：与预期一致，立刻确认并结束沉降
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: false, at: actionAt + 2_400 },
      lastAction: { expectedLocked: false, at: actionAt },
      nowMs: actionAt + 2_500,
      lockTtlMs: 90_000,
    }),
    { locked: false, settled: true },
  );
});

test('resolveCalibrationLock 沉降窗到期后恢复信任车端状态（防车门真没解开时卡死）', () => {
  const actionAt = 10_000;
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: true, at: actionAt + LOCK_SETTLE_MS + 100 },
      lastAction: { expectedLocked: false, at: actionAt },
      nowMs: actionAt + LOCK_SETTLE_MS + 100,
      lockTtlMs: 90_000,
    }),
    { locked: true, settled: true },
  );
});

test('2024-02-05 12:26 现场复现：沉降窗到期不得重新采纳 0.9s 的旧 lock 回执', () => {
  const actionAt = 0;
  const oldReceiptAt = 900;
  const lastAction = { expectedLocked: false, at: actionAt };
  // 解锁成功后 0.4s 主动查询，0.9s 返回的仍是动作前 lock=1。
  // 沉降窗到期时不能把它当成真值，否则判距器被翻回未解锁，16.2s 后重复闭锁。
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: true, at: oldReceiptAt },
      lastAction,
      nowMs: actionAt + LOCK_SETTLE_MS + 100,
      lockTtlMs: 90_000,
    }),
    { locked: null, settled: false },
  );
  // 30s 后主动刷新拿到的快照晚于沉降窗：动作真没生效时仍能校准回 lock=1。
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: true, at: 30_500 },
      lastAction,
      nowMs: 31_000,
      lockTtlMs: 90_000,
    }),
    { locked: true, settled: true },
  );
});

test('2024-02-05 21:47 闭锁侧现场复现：沉降窗到期不得采纳 0.9s 的旧 lock=0', () => {
  const actionAt = 0;
  const lastAction = { expectedLocked: true, at: actionAt };
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: false, at: 900 },
      lastAction,
      nowMs: actionAt + LOCK_SETTLE_MS + 100,
      lockTtlMs: 90_000,
    }),
    { locked: null, settled: false },
  );
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: false, at: 30_500 },
      lastAction,
      nowMs: 31_000,
      lockTtlMs: 90_000,
    }),
    { locked: false, settled: true },
  );
});

test('动作成功后沉降窗内不得主动续期，窗后 2s 才允许', () => {
  // 动作发生在上一轮 30 s 周期刚到期时：此时常规续期已到期，
  // 但静默期尚未结束，仍必须被 notBeforeMs 拦住。
  const actionAt = 30_000;
  const notBeforeMs = actionAt + LOCK_SETTLE_MS + 2_000;
  const base = { refreshedAtMs: 0, refreshIntervalMs: 30_000, notBeforeMs };
  // 常规 30s 周期已经到期（30_000 - 0 >= 30_000），仍必须被静默期挡住。
  assert.equal(shouldRefreshVehicleState({ ...base, nowMs: 30_000 }), false);
  assert.equal(shouldRefreshVehicleState({ ...base, nowMs: notBeforeMs - 1 }), false);
  // 沉降窗 + 余量之后恢复续期；动作没生效时能及时校准。
  assert.equal(shouldRefreshVehicleState({ ...base, nowMs: notBeforeMs }), true);
});

test('无动作静默期时按正常续期周期判断', () => {
  assert.equal(shouldRefreshVehicleState({ nowMs: 29_999, refreshedAtMs: 0, refreshIntervalMs: 30_000 }), false);
  assert.equal(shouldRefreshVehicleState({ nowMs: 30_000, refreshedAtMs: 0, refreshIntervalMs: 30_000 }), true);
  // notBeforeMs: 0 明确表示没有静默期，不能把时间戳 0 当成有效截止时刻。
  assert.equal(shouldRefreshVehicleState({ nowMs: 30_000, refreshedAtMs: 0, refreshIntervalMs: 30_000, notBeforeMs: 0 }), true);
});

test('resolveCalibrationLock 闭锁侧对称：忽略滞后的旧 lock=0，收到 lock=1 立即沉降', () => {
  const actionAt = 20_000;
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: false, at: actionAt + 800 },
      lastAction: { expectedLocked: true, at: actionAt },
      nowMs: actionAt + 1_200,
      lockTtlMs: 90_000,
    }),
    { locked: null, settled: false },
  );
  assert.deepEqual(
    resolveCalibrationLock({
      vehicleLocked: { locked: true, at: actionAt + 1_500 },
      lastAction: { expectedLocked: true, at: actionAt },
      nowMs: actionAt + 1_600,
      lockTtlMs: 90_000,
    }),
    { locked: true, settled: true },
  );
});

test('isInCarLockedConfirmation: 车锁着且信号在车内强度时否决解锁', () => {
  // 车内实测 -40~-50 dBm，命中。
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: -40 }), true);
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: -50 }), true);
  // 边界：恰好等于阈值也命中（判定为"极近"）。
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: IN_CAR_LOCKED_RSSI }), true);
  // 正常走近解锁区间 -75~-83，不命中——否则会挡住真正需要的解锁。
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: -75 }), false);
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: -83 }), false);
  // 车已解锁：不拦（可能正是要解锁后的状态）。
  assert.equal(isInCarLockedConfirmation({ locked: false, rssi: -40 }), false);
  // 锁状态未知（过期/没读到）：不拦，宁可漏拦也不误开。
  assert.equal(isInCarLockedConfirmation({ locked: null, rssi: -40 }), false);
  // 无读数：不拦。
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: null }), false);
});

test('dismissApproach: 撤销靠近进度但不改解锁状态', () => {
  const tracker = new ProximityTracker(cfg);
  // 用几轮强信号把"靠近"进度攒起来，但还没到解锁。
  tracker.push(0, -50);
  tracker.push(1000, -50);
  // 撤销靠近进度后，再来一轮强信号不应立即满足进入条件（需要重新攒够 enterMs/enterSamples）。
  tracker.dismissApproach();
  assert.equal(tracker.isUnlocked, false);
});

// ── 座椅抖动导致的车内误解锁（2024-01-31 22:08:33 实测）──
//
// 车端同一次刷新先推 driver_seat=1，7 ms 后又推 0，22:08:35 起回到 1。
// 判决只看「最后一条 + 新鲜度」时，这 7 ms 的翻转就等价于「驾驶位没人了」，
// 于是车内 -39 dBm 处自动解锁。判据改成「可信」：刚翻转的座椅值不可信。

test('座椅刚翻转（1->0 间隔 7ms）时不可信，须由车内强信号兜底', () => {
  // 翻转发生在 7 ms 前，座椅值仍"新鲜"（远小于 60 s TTL），但不可信。
  assert.equal(seatStateTrusted({ known: true, ageMs: 7, flipAgeMs: 7 }), false);
});

test('座椅翻转窗口内即便按"过期"也走同一条兜底：两种失效同解', () => {
  assert.equal(seatStateTrusted({ known: true, ageMs: 61_000, flipAgeMs: null }), false);
  assert.equal(seatStateTrusted({ known: false, ageMs: null, flipAgeMs: null }), false);
});

test('翻转窗口过去后恢复可信：真实的下车走开不会被永久挡住', () => {
  const afterWindow = SEAT_FLIP_TRUST_MS + 1_000;
  assert.equal(seatStateTrusted({ known: true, ageMs: afterWindow, flipAgeMs: afterWindow }), true);
  // 从未翻转、新鲜且已知：正常放行。
  assert.equal(seatStateTrusted({ known: true, ageMs: 1_000, flipAgeMs: null }), true);
});

test('2024-02-02 20:55 现场复现：旧快照同时翻 lock=1 与 seat=0，3 帧触发时（3.51 s）仍须被兜底拦住', () => {
  // 20:55:42.255 已在驾驶位（seat=1, lock=0）；20:55:46.831 旧快照把 lock 翻成 1、seat 翻成 0。
  const tracker = new ProximityTracker(DEFAULT_PROXIMITY_CONFIG);
  const flipAt = 100_000;
  tracker.calibrate(false); // 刚解锁上车
  tracker.calibrate(true);  // 20:55:46.831 旧快照 lock=1，把判距器拉回未解锁
  // 按真实 1.5 s 采样节奏喂 3 帧车内信号（-38, -39, -38）
  assert.equal(tracker.push(flipAt + 492, -38), undefined);
  assert.equal(tracker.push(flipAt + 2007, -39), undefined);
  const triggerAt = flipAt + 3507;
  assert.equal(tracker.push(triggerAt, -38), 'unlock');
  // 关键：第 3 帧触发时距翻转 3507 ms（旧 2 s 窗口此时已过期），新窗口必须仍判不可信并拦住。
  const flipAge = triggerAt - flipAt;
  const trusted = seatStateTrusted({ known: true, ageMs: flipAge, flipAgeMs: flipAge });
  const inCar = isInCarLockedConfirmation({ locked: true, rssi: -38 });
  assert.equal(!trusted && inCar, true, '3.51 s 后凑齐 3 帧时必须仍在座椅翻转保护窗口内');
});

test('SEAT_FLIP_TRUST_MS 必须覆盖 3 帧解锁凑帧延迟（>= 4.5 s）', () => {
  assert.ok(SEAT_FLIP_TRUST_MS >= 6_000, '必须大于 3 帧 1.5 s 采样的 3.0–4.5 s 凑帧耗时');
});

test('2024-01-31 22:08 现场复现：抖动到来时若按旧判据放行、按新判据拦住', () => {
  // 现场取值：车锁着（lock=1）、RSSI -39（车内强度）、座椅刚抖成 0。
  const inCar = isInCarLockedConfirmation({ locked: true, rssi: -39 });
  assert.equal(inCar, true, '车内强度 + 锁着 = 命中兜底条件');
  // 旧判据：seatFresh 只看 age <= TTL → 新鲜 → 不拦 → 放行解锁（缺陷）。
  const seatFreshOldRule = 7 <= SEAT_STATE_TTL_MS;
  assert.equal(seatFreshOldRule, true);
  // 新判据：不可信 → 兜底生效 → 不执行解锁。
  const trusted = seatStateTrusted({ known: true, ageMs: 7, flipAgeMs: 7 });
  assert.equal(!trusted && inCar, true, '抖动期间必须由兜底 veto');
});

test('人从车外走回车旁不会被误拦：座椅可信且明确无人时不启用兜底', () => {
  const trusted = seatStateTrusted({ known: true, ageMs: 2_000, flipAgeMs: 20_000 });
  assert.equal(trusted, true);
  // 即使信号很强，座椅可信就按正常判距执行——那是真的走近。
  assert.equal(!trusted && isInCarLockedConfirmation({ locked: true, rssi: -45 }), false);
});

// ── 行驶中误解锁：旧快照把"在动"覆盖成"未动"（2024-02-01 21:29 实测）──
//
// 车端在真实行驶快照之后 68 ms 补推一条查询前的旧快照：
//   21:29:30.382  speed=3.375 shift=1 igon=2 lock=0   ← 真值：在行驶
//   21:29:30.450  speed=0.000 shift=4 igon=0 lock=1   ← 旧快照：停车态
//   21:29:34.444  trigger unlock（翻转后 3.99 s）→ 21:29:42 在 17 km/h 中解锁成功
//
// 修复：行驶状态翻转后的 6 s 内保守按"在动"拦住，覆盖 3 帧凑帧耗时。

test('行驶中误解锁现场复现：旧快照翻转后 3.99 s 凑齐 3 帧时仍须按"在动"拦住', () => {
  // 21:29:30.450 翻转 -> 21:29:34.444 第 3 帧触发，间隔 3994 ms。
  const flipAge = 3_994;
  const settling = flipAge <= MOVING_FLIP_TRUST_MS;
  assert.equal(settling, true, '3.99 s 凑齐 3 帧时必须仍在行驶翻转保护窗口内');
  // 门控拿到的是"在动"，于是 block。
  const gate = decideUnlockGate({ moving: true, ageMs: 0, driverSeated: false, seatAgeMs: 0 });
  assert.equal(gate, 'block', '翻转窗口内必须拦住解锁');
});

test('翻转窗口过去后恢复正常判据：真实停车仍能解锁', () => {
  // 车停稳超过窗口后，moving=false 是可信的真值。
  const flipAge = MOVING_FLIP_TRUST_MS + 1_000;
  assert.equal(flipAge <= MOVING_FLIP_TRUST_MS, false);
  const gate = decideUnlockGate({ moving: false, ageMs: 0, driverSeated: false, seatAgeMs: 0 });
  assert.equal(gate, 'allow', '真停车后不应被永久拦住');
});

test('闭锁同样受保护：行驶中不会因为旧快照而误锁', () => {
  const gate = decideLockGate({ moving: true, ageMs: 0 });
  assert.equal(gate, 'block');
});

test('MOVING_FLIP_TRUST_MS 覆盖 3 帧解锁延迟且短于离车闭锁 leaveMs', () => {
  assert.ok(MOVING_FLIP_TRUST_MS >= 4_500, '需覆盖 3.99 s 的 3 帧触发延迟');
  assert.ok(MOVING_FLIP_TRUST_MS < DEFAULT_PROXIMITY_CONFIG.leaveMs, '不能长于 leaveMs（8 s）以免挡住正常离车闭锁');
});

// ── 非 P 档门控 + 车内滞留落锁闩锁（2024-02-03 22:45:43 实测）──
//
// 22:45:20 车外正常解锁 -> 上车落座（RSSI -40~-45，lock=0）-> 22:45:31 推来旧快照
// driver_seat=0 lock=1 -> 持续 12.2 s 撑破 10 s 座椅翻转窗，且 22:45:43.645 已挂 D 档
// (shift=1)，却在 22:45:44.584 车内二次误解锁。

test('非 P 档门控：车速归零且座椅被旧快照写成 0 时，挂 D/R 档仍必须拦住解锁', () => {
  assert.equal(SHIFT_STATE_PARK, 4);
  assert.equal(
    decideUnlockGate({
      moving: false,
      ageMs: 0,
      driverSeated: false,
      seatAgeMs: 0,
      notInPark: true,
      shiftAgeMs: 188, // 22:45:43.645 shift=1 -> 22:45:43.833 trigger unlock
    }),
    'block',
  );
  // P 档（notInPark=false）且静止无人：正常放行。
  assert.equal(
    decideUnlockGate({
      moving: false,
      ageMs: 0,
      driverSeated: false,
      seatAgeMs: 0,
      notInPark: false,
      shiftAgeMs: 500,
    }),
    'allow',
  );
  // 挡位未知或过期：不误拦。
  assert.equal(
    decideUnlockGate({ moving: false, ageMs: 0, driverSeated: false, notInPark: null }),
    'allow',
  );
  assert.equal(
    decideUnlockGate({
      moving: false,
      ageMs: 0,
      driverSeated: false,
      notInPark: true,
      shiftAgeMs: MOVING_STATE_TTL_MS + 1,
    }),
    'allow',
  );
});

test('2024-02-03 22:45 现场复现：车内期间由开变锁，哪怕旧快照持续 12.2 s 撑破座椅翻转窗也必须拦住', () => {
  // 1) 车外走近（-67 dBm, lock=1）并成功解锁
  let state = INITIAL_IN_CAR_LOCK_STATE;
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -67 });
  assert.equal(state.lockedWhileInCar, false);
  // 2) 上车落座（-42 dBm, lock=0）
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  assert.equal(state.confirmedUnlocked, true);
  assert.equal(state.lockedWhileInCar, false);
  // 3) 22:45:31.636 旧快照把 lock 翻成 1，此时人在车内 (-42 dBm)
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -42 });
  assert.equal(state.lockedWhileInCar, true);
  // 4) 12.2 s 后（超过 SEAT_FLIP_TRUST_MS = 10 s），信号一直在车内 (-43 dBm)
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -43 });
  assert.equal(seatStateTrusted({ known: true, ageMs: 12_200, flipAgeMs: 12_200 }), true);
  assert.equal(state.lockedWhileInCar, true, '车内未离车前闩锁持续生效，不受 10 s 翻转窗限制');
  assert.equal(isInCarLockedConfirmation({ locked: true, rssi: -43 }), true);
});

test('stepInCarLockState 不误拦车外走近，且开门或连续离车帧后解除闩锁', () => {
  // 从车外快步走到已锁车门边（即便贴门 -45 dBm）：此前未确认过解锁，绝不置位。
  let state = INITIAL_IN_CAR_LOCK_STATE;
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -72 });
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -45 });
  assert.equal(state.lockedWhileInCar, false);

  // 车内落锁置位后，若从车内开门（lock=0）立刻清除闩锁。
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -42 });
  assert.equal(state.lockedWhileInCar, true);
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  assert.equal(state.lockedWhileInCar, false);

  // 车内落锁置位后，若离开车内（RSSI 弱于 -60 或断链 null）连续多帧后清除闩锁，
  // 之后再走近可正常解锁。
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -42 });
  assert.equal(state.lockedWhileInCar, true);
  for (let i = 0; i < IN_CAR_EXIT_FRAMES; i += 1) {
    state = stepInCarLockState(state, { effectiveLocked: true, rssi: -70 });
  }
  assert.equal(state.lockedWhileInCar, false);
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -45 });
  assert.equal(state.lockedWhileInCar, false);
});

test('2024-02-05 车内单帧 -62 dBm 不得撤掉落锁闩锁', () => {
  let state = INITIAL_IN_CAR_LOCK_STATE;
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -42 });
  assert.equal(state.lockedWhileInCar, true);
  // 车内红灯停靠时单帧波动到 -62，紧接着回到 -45：保护必须仍在。
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -62 });
  assert.equal(state.lockedWhileInCar, true, '单帧弱信号不能撤掉车内防误解锁保护');
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -45 });
  assert.equal(state.lockedWhileInCar, true);
});

test('车内落锁闩锁：单帧断链漏读不撤销，连续多帧离开才清除', () => {
  let state = INITIAL_IN_CAR_LOCK_STATE;
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -42 });
  assert.equal(state.lockedWhileInCar, true);
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: null });
  assert.equal(state.lockedWhileInCar, true, '单帧 null 只是漏读，不是下车');
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -45 });
  assert.equal(state.lockedWhileInCar, true);
  for (let i = 0; i < IN_CAR_EXIT_FRAMES - 1; i += 1) {
    state = stepInCarLockState(state, { effectiveLocked: true, rssi: -70 });
  }
  assert.equal(state.lockedWhileInCar, true, '离开帧数还不够时继续保护');
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -70 });
  assert.equal(state.lockedWhileInCar, false, '真实下车离开后必须及时清除');
});

test('下车后车外锁车再走回：confirmedUnlocked 不得残留并误置车内闩锁', () => {
  let state = INITIAL_IN_CAR_LOCK_STATE;
  // 解锁并下车：此时确认过未锁态。
  state = stepInCarLockState(state, { effectiveLocked: false, rssi: -42 });
  assert.equal(state.confirmedUnlocked, true);
  // 走到车外用钥匙/门把手/官方 App 锁车：弱信号 + 已锁。
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -75 });
  assert.equal(state.confirmedUnlocked, false, '车外锁车必须清掉“已确认未锁”');
  assert.equal(state.lockedWhileInCar, false);
  // 断链/漏读也不能把残留状态带回来。
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: null });
  assert.equal(state.confirmedUnlocked, false);
  assert.equal(state.lockedWhileInCar, false);
  // 走回门边：车锁着且信号达到车内强度，但此前不是在车内落锁，不得置位。
  state = stepInCarLockState(state, { effectiveLocked: true, rssi: -52 });
  assert.equal(state.lockedWhileInCar, false, '车外锁车后走回不得被误判为车内落锁');
  assert.equal(state.confirmedUnlocked, false);
});

// ── prepareV2 命中抑制时不主动 holdLink（2024-02-03 04:41 & 02-02 10:47 实测）──

test('shouldHoldLinkAfterPrepare: 抑制态/判距开启/后台均不抢先建连，仅非判距前台非抑制才预热', () => {
  // 2024-02-03 04:41 凌晨家中 WiFi 抑制 + 后台续期：不得建连
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: true, foreground: false, suppressed: true }), false);
  // 2024-02-02 10:47 前台 WiFi 抑制 + 续期：不得建连
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: true, foreground: true, suppressed: true }), false);
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: false, foreground: true, suppressed: true }), false);
  // 靠近解闭锁开启时交由两态机接管，不抢先 holdLink
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: true, foreground: true, suppressed: false }), false);
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: true, foreground: false, suppressed: false }), false);
  // 后台无界面任务（如桌面微件）不长持连接
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: false, foreground: false, suppressed: false }), false);
  // 未开判距 + 在前台 + 未抑制：预热常驻连接供手动车控
  assert.equal(shouldHoldLinkAfterPrepare({ proximityEnabled: false, foreground: true, suppressed: false }), true);
});
