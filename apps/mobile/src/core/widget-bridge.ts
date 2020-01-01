/**
 * 桌面组件与 JS 侧的接口：下发指令、回写完整状态快照。
 *
 * 组件上的按钮不是打开 App，而是由 `WidgetHeadlessService` 起一个无界面 JS 任务
 * 直接下发——签名、密钥池、MQTT 凭据全在这一侧，原生拿不到。因此这个模块承担两件事：
 *
 * 1. `runWidgetCommand()`：组件点击后的完整下发流程，可脱离界面运行；
 * 2. `publishStatus()`：把 MQTT 读到的整包状态写回快照，让组件重画并显示执行反馈。
 *
 * 两条路径都复用 `carLink`，不另建一套连接逻辑。
 *
 * 快照的键名与原生 `WidgetSnapshot.kt` 必须逐字一致（同一个 SharedPreferences
 * "xpeng"、同一个键 `widget.snapshot`）。两侧都会写这份 JSON，所以写入一律走
 * 「读旧 JSON → 合并补丁 → 写回」，不能整包覆盖：原生写的是执行反馈，JS 写的是
 * 车辆读数，覆盖会把对方刚写的那几个字段清掉。
 */
import { carLink, type LinkState } from './car';
import { native, StorageKey, xpLog } from './native';
import { sessionStore } from './session';
import type { Vehicle, VehicleStatus } from '@xpeng/protocol/src/vehicles';
import { COMMANDS } from '@xpeng/protocol/src/commands';
import type { CommandDef } from '@xpeng/protocol/src/commands';
import { sendVehicleCommand } from '@xpeng/protocol/src/ble-v2-routing';
import { supportsBleKey } from '@xpeng/protocol/src/vehicle-model';
import { bleLink } from './ble';
import { CUSTOM_COMMAND_IDS, type CustomCommandId } from './quick-commands';
import { lockDirection, triState } from './widget-lock';

/** 组件上能触发的动作：主 App 的 14 项快捷指令 + 手动刷新。 */
export type WidgetCommandId = CustomCommandId | 'refresh';

export type WidgetCommandOutcome =
  | { ok: true }
  | { ok: false; reason: 'anonymous' | 'no-vehicle' | 'unsupported' | 'failed'; detail: string };

/**
 * 读一次车辆状态的超时。
 *
 * 冷启动判方向、指令下发后回读都卡在这个值上：太短会拿不到回执（车端回执实测
 * 0.2–2 s，慢的时候到 4 s），太长会让组件上的「执行中…」长时间不落地。
 */
const STATUS_READ_TIMEOUT_MS = 5_000;

/**
 * 等 MQTT 连接落定的上限。
 *
 * 建连要取一次凭据再握手，实测 1–3 秒；给到 10 秒是为了覆盖弱网下的重试，
 * 超过就按失败反馈，不让组件一直挂着「正在执行…」。
 */
const CONNECT_SETTLE_TIMEOUT_MS = 10_000;

/** 执行反馈的语气，原生按它挑颜色。 */
export type FeedbackTone = 'pending' | 'ok' | 'error';

/**
 * 组件点一下 → 下发对应车控指令。
 *
 * 外层兜住一切未捕获异常：这条链路跑在无界面任务里，没人会看见抛出的异常，只有
 * 组件上那一格会永远停在「正在执行…」（35 秒后才自然过期）。所以任何崩溃都必须
 * 落成一条失败反馈再退出。
 */
export async function runWidgetCommand(commandId: string): Promise<WidgetCommandOutcome> {
  const id = commandId as WidgetCommandId;
  try {
    return await executeWidgetCommand(id);
  } catch (e) {
    xpLog('widget', `command=${id} crashed: ${errText(e)}`, 'e');
    await finish(id, 'error', `失败：${shortError(errText(e))}`).catch(() => {});
    return { ok: false, reason: 'failed', detail: errText(e) };
  }
}

async function executeWidgetCommand(id: WidgetCommandId): Promise<WidgetCommandOutcome> {
  if (id !== 'refresh' && !CUSTOM_COMMAND_IDS.includes(id as CustomCommandId)) {
    // 原生点击时已经写过「正在执行…」；这里必须把它改成失败，否则那一格要挂 35 秒
    // 才自然过期。
    await finish(id, 'error', '失败：不支持的指令');
    return { ok: false, reason: 'unsupported', detail: id };
  }

  // 冷启动场景：组件点击会把整个 RN 运行时拉起来，此时 App.tsx 的 useEffect 里
  // 那次 sessionStore.init() 还没跑，状态停在 loading。不主动初始化的话，下面
  // 的「未登录」判断会把每一次点击都拒掉——这是组件「点了没反应」的根因。
  if (sessionStore.current.kind === 'loading') {
    await sessionStore.init().catch((e) => xpLog('widget', `session init failed: ${errText(e)}`, 'w'));
  }
  if (sessionStore.current.kind !== 'active') {
    await finish(id, 'error', '失败：未登录');
    return { ok: false, reason: 'anonymous', detail: '未登录' };
  }

  const vehicle = await ensureVehicle();
  if (!vehicle) {
    await finish(id, 'error', '失败：没有可用车辆');
    return { ok: false, reason: 'no-vehicle', detail: '没有可用车辆' };
  }

  // 无界面任务里没有界面去驱动连接：先确保在线，否则 carLink.send 会直接返回「连接未就绪」。
  if (carLink.linkState !== 'online') {
    const uid = (sessionStore.current as { session: { uid: number } }).session.uid;
    try {
      await carLink.connect(vehicle.vin, uid);
    } catch (e) {
      await finish(id, 'error', '失败：连接失败');
      return { ok: false, reason: 'failed', detail: `连接失败：${errText(e)}` };
    }
    // `carLink.connect` 会吞掉内部异常、并且在状态已是 connecting 时直接 return，
    // 所以「await 返回」不等于「连上了」。必须等状态真的落定，否则后面会带着
    // 一条没建好的链路去下发，用户看到的是「指令发出去了但车没反应」。
    const settled = await waitForLinkSettled(CONNECT_SETTLE_TIMEOUT_MS);
    if (settled !== 'online') {
      await finish(id, 'error', '失败：连接失败');
      return { ok: false, reason: 'failed', detail: `连接未就绪（${settled}）` };
    }
  }

  if (id === 'refresh') return refreshSnapshot();

  const resolved = await resolveCommand(id, vehicle);
  if ('error' in resolved) {
    await finish(id, 'error', resolved.error);
    return { ok: false, reason: resolved.reason, detail: resolved.detail };
  }

  // P5 的门锁与闪灯走 BLE V2，需要先准备好车辆上下文（材质预签），否则
  // executePreparedV2 会抛「context is not prepared」。无界面任务没有界面去准备，
  // 所以这里补一次；非 P5 车型 autoPrepareV2 本身是空操作。
  try {
    await bleLink.autoPrepareV2(vehicle);
  } catch (e) {
    xpLog('widget', `ble prepare failed: ${errText(e)}`, 'w');
  }

  const result = await sendVehicleCommand(vehicle, resolved.def, {
    send: (d) => carLink.send(d),
    executePreparedV2: (vin, code) => bleLink.executePreparedV2(vin, code),
  });
  xpLog('widget', `command=${id} def=${resolved.def.id} ok=${result.ok} err=${result.error ?? '-'}`);
  if (!result.ok) {
    await finish(id, 'error', `失败：${shortError(result.error)}`);
    return { ok: false, reason: 'failed', detail: result.error ?? '下发失败' };
  }

  // 下发后必须**等**一次真实回读再落盘：旧实现 fire-and-forget，任务在回执到达前就
  // resolve，组件上永远看不到新状态与新反馈（用户看到的就是「点了没反应」）。
  const fresh = await readStatusQuietly();
  await finish(id, 'ok', successText(id, fresh), fresh ? snapshotFields(fresh) : undefined);
  return { ok: true };
}

/** 手动刷新：建连 + 读一次完整状态，把读数与「已刷新」一起写回。 */
async function refreshSnapshot(): Promise<WidgetCommandOutcome> {
  const status = await readStatusQuietly();
  if (!status) {
    await finish('refresh', 'error', '失败：未收到车辆状态');
    return { ok: false, reason: 'failed', detail: '未收到车辆状态' };
  }
  await finish('refresh', 'ok', '已刷新', snapshotFields(status));
  return { ok: true };
}

/**
 * 把快捷指令 id 翻译成一条真实车控指令。
 *
 * 开关类的方向取决于当前状态（锁 → 解锁、未锁 → 锁止），状态未知时**不能盲发**：
 * 旧实现把 `carLink.status == null` 当成「未锁」直接发上锁，冷启动时点一下「中控锁」
 * 反而把已经解锁的车又锁上（或反之），是实打实的误操作。
 */
async function resolveCommand(
  id: CustomCommandId,
  vehicle: Vehicle,
): Promise<{ def: CommandDef } | { error: string; reason: 'unsupported' | 'failed'; detail: string }> {
  switch (id) {
    case 'doorLock': {
      const dir = await resolveLockDirection();
      if (!dir) {
        return {
          error: '失败：未获取到锁状态，请先刷新',
          reason: 'failed',
          detail: 'lock state unknown',
        };
      }
      const def = COMMAND_BY_ID[dir === 'lock' ? 'door.lock' : 'door.unlock'];
      return def ? { def } : { error: '失败：指令缺失', reason: 'unsupported', detail: 'door.lock' };
    }
    case 'acOn': {
      const status = await statusForDirection();
      const on = status?.instant?.hvac?.hvac_on === 1;
      const def = COMMAND_BY_ID[on ? 'hvac.off' : 'hvac.on'];
      return def ? { def } : { error: '失败：指令缺失', reason: 'unsupported', detail: 'hvac.on' };
    }
    case 'sentinelOn': {
      const status = await statusForDirection();
      const on = status?.instant?.ext?.soldier_camera_status === 1;
      const def = COMMAND_BY_ID[on ? 'sentinel.off' : 'sentinel.on'];
      return def ? { def } : { error: '失败：指令缺失', reason: 'unsupported', detail: 'sentinel.on' };
    }
    case 'tailgateOpen': {
      if (!supportsBleKey(vehicle)) {
        return { error: '失败：尾门需要蓝牙钥匙，当前车型尚未适配', reason: 'unsupported', detail: 'tailgate requires BLE V2' };
      }
      const status = await statusForDirection();
      const open = (status?.instant?.door?.trunk_ajar_st ?? 0) > 0;
      const def = COMMAND_BY_ID[open ? 'trunk.close' : 'trunk.open'];
      return def ? { def } : { error: '失败：指令缺失', reason: 'unsupported', detail: 'trunk.open' };
    }
    default: {
      const def = COMMAND_BY_ID[STATIC_COMMAND[id]];
      return def
        ? { def }
        : { error: '失败：指令缺失', reason: 'unsupported', detail: STATIC_COMMAND[id] };
    }
  }
}

/** 非开关类快捷指令 → 真实指令 id；与主 App `quick-dispatch.ts` 的静态映射一致。 */
const STATIC_COMMAND: Record<Exclude<CustomCommandId, 'doorLock' | 'acOn' | 'sentinelOn' | 'tailgateOpen'>, string> = {
  flash: 'light.flash',
  horn: 'light.horn',
  windowClose: 'window.up',
  windowVent: 'window.down',
  shadeOpen: 'shade.open',
  shadeClose: 'shade.close',
  quickCool: 'hvac.quickCool',
  quickWarm: 'hvac.quickWarm',
  highTempSterilize: 'hvac.highTemp',
  tempPark: 'temp.park',
};

/** `COMMANDS` 是数组，按 id 索引一次，与车控页用同一份指令表。 */
const COMMAND_BY_ID: Record<string, CommandDef> = Object.fromEntries(
  COMMANDS.map((def) => [def.id, def]),
);

/** 判方向用的状态：先内存，再真读一次，最后才看未过期快照。 */
async function statusForDirection(): Promise<VehicleStatus | null> {
  if (carLink.status) return carLink.status;
  return readStatusQuietly();
}

/**
 * 当前该「锁」还是「解锁」：实时状态 → 现场读一次 → 未过期快照。
 *
 * 返回 null 表示确实不知道：调用方必须给出「未获取到锁状态，请先刷新」，绝不盲发。
 * 判定规则本身在 `widget-lock.ts` 里（纯函数，有单测）。
 */
async function resolveLockDirection(): Promise<'lock' | 'unlock' | null> {
  // 实时值只有在严格等于 1 / 0 时才算数：`-1`（未同步）这类值必须当作未知继续往下找，
  // 不能因为「有个数字」就拿来定方向。
  const fromLive = lockDirection(carLink.status?.instant?.door?.driver_door_lock_st, null, Date.now());
  if (fromLive) return fromLive;
  // 冷启动：内存里没有状态，先真读一次（4–5 秒），读不到才看快照。
  const fresh = await readStatusQuietly();
  const fromRead = lockDirection(fresh?.instant?.door?.driver_door_lock_st, null, Date.now());
  if (fromRead) return fromRead;
  return lockDirection(undefined, await readSnapshotRaw(), Date.now());
}

/** 等连接状态离开 connecting；超时按当前状态返回。 */
async function waitForLinkSettled(timeoutMs: number): Promise<LinkState> {
  if (carLink.linkState !== 'connecting') return carLink.linkState;
  return new Promise<LinkState>((resolve) => {
    let done = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const settle = (state: LinkState) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      unsub?.();
      resolve(state);
    };
    unsub = carLink.subscribe((state) => {
      if (state !== 'connecting') settle(state);
    });
    timer = setTimeout(() => settle(carLink.linkState), timeoutMs);
  });
}

/** 读一次状态，失败/超时都返回 null，不抛。 */
async function readStatusQuietly(): Promise<VehicleStatus | null> {
  try {
    return await carLink.readStatus(STATUS_READ_TIMEOUT_MS);
  } catch (e) {
    xpLog('widget', `readStatus failed: ${errText(e)}`, 'w');
    return null;
  }
}

/**
 * 组件任务里没有界面持有的车辆对象，需要自己拉一次；同一账号、同一进程内只拉一次。
 *
 * 缓存必须带 uid：切号后旧账号的车还留着的话，组件上的点击会把指令发给上一个人的车。
 */
let cachedVehicle: Vehicle | null = null;
let cachedVehicleUid: number | null = null;
async function ensureVehicle(): Promise<Vehicle | null> {
  const current = sessionStore.current;
  if (current.kind !== 'active') return null;
  const uid = current.session.uid;
  if (cachedVehicle && cachedVehicleUid === uid) return cachedVehicle;
  try {
    const data = await sessionStore.call<{ vehicles: Vehicle[] }>('/biz/v5/vehicle/v2/myVehicles', {});
    const after = sessionStore.current;
    // 请求期间可能已登出或切号：旧请求不得写进新账号的缓存。
    if (after.kind !== 'active' || after.session.uid !== uid) return null;
    cachedVehicle = data?.vehicles?.[0] ?? null;
    cachedVehicleUid = uid;
    return cachedVehicle;
  } catch (e) {
    xpLog('widget', `load vehicles failed: ${errText(e)}`, 'w');
    return null;
  }
}

/**
 * 把整包车辆状态折算成组件快照字段。
 *
 * 三态字段一律用 `1 / 0 / -1`：组件要区分「关」与「不知道」，全用布尔会把未同步
 * 的状态显示成「关」——锁状态那样显示会让人以为车锁好了。
 */
function snapshotFields(status: VehicleStatus): Record<string, unknown> {
  const instant = status?.instant;
  const charge = instant?.charge;
  const door = instant?.door;
  const hvac = instant?.hvac;
  const lock = door?.driver_door_lock_st;
  // 充电中的判据与车控页一致：`time_to_complete_charge_min > 0`。`charging_state`
  // 的取值语义在逆向文档里没有实证（§5.6 只列了字段），不能拿它下结论。
  const chargeMin = charge?.time_to_complete_charge_min;
  return {
    soc: intOrNull(charge?.battery_soc),
    rangeKm: intOrNull(instant?.odometer?.avalible_driving_distance),
    updatedAt: Date.now(),
    isCharging: typeof chargeMin === 'number' && chargeMin > 0,
    // 组件状态行要显示「充电中 · 约 N 分充满」，所以剩余分钟必须单独落盘：
    // 只有布尔量时只能写「充电中」，用户看不到还要等多久。
    chargeRemainMin: typeof chargeMin === 'number' && chargeMin > 0 ? Math.round(chargeMin) : null,
    lockState: triState(lock),
    fiveDoorClosed: fiveDoorClosed(door),
    acOn: triState(hvac?.hvac_on),
    innerTemp: floatOrNull(hvac?.hvac_inner_temp),
    targetTemp: floatOrNull(hvac?.hvac_temp),
    online: carLink.linkState === 'online',
    bleConnected: bleLink.uiState.connected,
  };
}

/** 五门是否全关：1 全关 / 0 未全关 / -1 未知（与 `vehicle-summary.ts` 同一口径）。 */
function fiveDoorClosed(door: VehicleStatus['instant']['door'] | undefined): number {
  if (!door) return -1;
  const values = [
    door.driver_door_ajar_st,
    door.passenger_door_ajar_st,
    door.rear_left_door_ajar_st,
    door.rear_right_door_ajar_st,
    door.trunk_ajar_st,
  ];
  if (values.some((v) => typeof v !== 'number')) return -1;
  return values.every((v) => v === 0) ? 1 : 0;
}

function intOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null;
}

function floatOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 执行成功后的结论文案。
 *
 * 优先用刚读回来的真实状态说话（「已锁止」比「指令已下发」有用得多）；读不到才退回
 * 中性说法，绝不在没有证据时宣称动作已完成。
 */
function successText(id: WidgetCommandId, status: VehicleStatus | null): string {
  const instant = status?.instant;
  switch (id) {
    case 'doorLock': {
      const st = instant?.door?.driver_door_lock_st;
      if (st === 1) return '已锁止';
      if (st === 0) return '已解锁';
      return '锁车指令已下发';
    }
    case 'acOn': {
      const on = instant?.hvac?.hvac_on;
      if (on === 1) return '空调已开启';
      if (on === 0) return '空调已关闭';
      return '空调指令已下发';
    }
    case 'sentinelOn': {
      const on = instant?.ext?.soldier_camera_status;
      if (on === 1) return '哨兵已开启';
      if (on === 0) return '哨兵已关闭';
      return '哨兵指令已下发';
    }
    case 'tailgateOpen': {
      const ajar = instant?.door?.trunk_ajar_st;
      if (typeof ajar === 'number') return ajar > 0 ? '尾门已开启' : '尾门已关闭';
      return '尾门指令已下发';
    }
    case 'tempPark':
      return '已开启临停';
    case 'flash':
      return '已闪灯';
    case 'horn':
      return '已鸣笛';
    case 'windowVent':
      return '车窗已通风';
    case 'windowClose':
      return '车窗已关闭';
    case 'shadeOpen':
      return '遮阳帘已打开';
    case 'shadeClose':
      return '遮阳帘已关闭';
    case 'quickCool':
      return '已开启极速降温';
    case 'quickWarm':
      return '已开启极速升温';
    case 'highTempSterilize':
      return '已开启高温抑菌';
    case 'refresh':
      return '已刷新';
  }
}

/**
 * 收尾：一次写入「最新读数（可选）+ 结论反馈」，并重画组件。
 *
 * 只写一次是为了让组件在同一帧里既更新读数又更新提示；分两次写会闪两下。
 * `pendingAction` 由这里清空（执行中的态由原生点击时写）——但只清自己那一格：
 * 另一个格子可能还在跑，无条件清空会把它正在显示的「正在…」抹掉。
 */
async function finish(
  action: WidgetCommandId,
  tone: FeedbackTone,
  text: string,
  fields?: Record<string, unknown>,
): Promise<void> {
  await mutateSnapshot((current) => {
    // 只清自己那一格的在途态：同一时刻可能有两格先后被点（比如先锁车再开空调），
    // 先结束的任务若无条件清空，会把后一格仍在执行的「正在…」抹掉。
    const pending = current.pendingAction;
    const stillRunningOther = typeof pending === 'string' && pending !== '' && pending !== action;
    const merged: Record<string, unknown> = { ...current, ...(fields ?? {}) };
    if (stillRunningOther) {
      // 另一格还在跑：只把最新读数并进去。此时快照里的反馈字段属于那一格的在途态，
      // 覆写会让顶栏从「正在开空调…」跳成「已锁止」，等于谎报还没结束的动作。
      return merged;
    }
    return {
      ...merged,
      pendingAction: null,
      // 执行结束后 pendingAction 清空，但 1×4 / 2×2 还要在那一格短暂显示
      // 「已发送 / 失败」，所以把动作 id 单独留在 feedbackAction 里。
      feedbackAction: action,
      feedbackTone: tone,
      feedbackText: text,
      feedbackUpdatedAt: Date.now(),
    };
  });
  xpLog('widget', `feedback action=${action} tone=${tone} text=${text}`);
}

/** 读旧快照的原始 JSON；解析失败按空对象处理，不让一条坏数据卡死整条链路。 */
async function readSnapshotRaw(): Promise<Record<string, unknown>> {
  try {
    const raw = await native.storageGet(StorageKey.widgetSnapshot);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * 串行化的「读 → 合并 → 写 → 重画」。
 *
 * 三档组件、连接态变化与 `publishStatus` 都可能在同一瞬间写这份快照；不加串行链时，
 * 两次读-改-写会互相覆盖（典型表现：刚点的那一格「正在执行…」被一条状态更新抹掉）。
 * 链上的失败不影响后续写入，失败本身仍然抛给调用方。
 */
let snapshotChain: Promise<void> = Promise.resolve();

function mutateSnapshot(mutate: (current: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
  const run = snapshotChain.then(async () => {
    const next = mutate(await readSnapshotRaw());
    await native.storageSet(StorageKey.widgetSnapshot, JSON.stringify(next));
    // 落盘后立刻让桌面重画：不调这一步，组件要等下一次 launcher 主动 onUpdate
    // 才会变，而 updatePeriodMillis 是 30 分钟，实际等于永远不变。
    await native.refreshWidgets().catch(() => 0);
  });
  snapshotChain = run.catch(() => {});
  return run;
}

/** 合并补丁后落盘，并让桌面组件重画。 */
function writeSnapshot(patch: Record<string, unknown>): Promise<void> {
  return mutateSnapshot((current) => ({ ...current, ...patch }));
}

/**
 * 把车辆状态写回原生并让组件重画。
 *
 * 键名与 `WidgetSnapshot.kt` 一致（`widget.snapshot`），原生直接读同一个
 * SharedPreferences。写的是整数或 null——没有读数时组件显示「—」，不显示 0。
 */
export async function publishStatus(status: VehicleStatus): Promise<void> {
  await writeSnapshot(snapshotFields(status));
}

/** 供界面在拿到新状态时调用；与 publishStatus 同一份落盘。 */
export async function publishWidgetSnapshot(status: VehicleStatus | null): Promise<void> {
  if (!status) return;
  await publishStatus(status);
}

/**
 * 连接态变化也要落盘：组件要能区分「离线」与「车辆状态未知」。
 *
 * 只在真的变了才写——`bleLink.subscribe` 在认证各阶段会连续回调多次，每次都写
 * SharedPreferences 并广播重画是白烧电。
 */
let lastConnection: { online: boolean; bleConnected: boolean } | null = null;
export async function publishConnectionState(): Promise<void> {
  const next = {
    online: carLink.linkState === 'online',
    bleConnected: bleLink.uiState.connected,
  };
  if (lastConnection?.online === next.online && lastConnection?.bleConnected === next.bleConnected) {
    return;
  }
  lastConnection = next;
  await writeSnapshot(next);
}

/** 失败文案要短：组件上只有一行位置，错误原文往往是一整段协议描述。 */
function shortError(error: string | undefined): string {
  if (!error) return '下发失败';
  const firstLine = error.split(/[；;\n]/)[0] ?? error;
  return firstLine.length > 24 ? `${firstLine.slice(0, 24)}…` : firstLine;
}

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
