/**
 * 原生能力的 JS 侧门面。三样东西：带 mTLS 的 HTTP、MQTT 长连接、本地存储。
 *
 * 全部走一个自研模块 `XpengNet`（`android/.../bridge/XpengNetModule.kt`），
 * 不引 OkHttp / Paho / AsyncStorage：只用到「POST + 客户端证书」「MQTT 三件事」
 * 「读写两个字符串」，加起来不到 400 行 Kotlin，比三个依赖更省包体积。
 *
 * `log()` 是给真机自测用的：release 下 console.* 的 TAG 由 RN 固定为
 * ReactNativeJS、会混入框架日志，无法按业务过滤；统一走原生 Log 用字面量
 * XPSession 作 TAG，一条 `adb logcat -s XPSession` 就能收全续期链路。
 */
import { NativeEventEmitter, NativeModules } from 'react-native';
import { base64Decode, installSecureRandom } from '@xpeng/protocol/src/bytes';

const Native = NativeModules.XpengNet as {
  post(
    host: string,
    path: string,
    headers: Record<string, string>,
    body: string,
    clientCertPem: string | null,
    clientKeyPem: string | null,
  ): Promise<{ status: number; body: string; setCookie: string[] }>;
  mqttConnect(
    id: string,
    host: string,
    port: number,
    clientId: string,
    username: string,
    password: string,
    topics: Record<string, string>,
  ): Promise<number>;
  mqttPublish(id: string, topic: string, payload: string): Promise<void>;
  mqttDisconnect(id: string): Promise<void>;
  /** 断线退避重连：用原生 Handler 计时（RN setTimeout 后台被冻结），到点发 xpeng-mqtt-reconnect-due。 */
  scheduleMqttReconnect(id: string, delayMs: number): Promise<null>;
  cancelMqttReconnect(id: string): Promise<null>;
  storageGet(key: string): Promise<string | null>;
  storageSet(key: string, value: string): Promise<void>;
  storageRemove(key: string): Promise<void>;
  log(level: 'i' | 'w' | 'e', tag: string, message: string): void;
  /** 让桌面组件重画；返回一共重画了几个组件实例。 */
  refreshWidgets(): Promise<number>;
  /** 密码学安全的随机字节（base64）；协议库的随机数都取自这里。 */
  randomBytes(count: number): Promise<string>;
  /** 老 P7：读取官方 App 本地保存的蓝牙钥匙数据，需要 root。 */
  readP7KeyMessages(): Promise<Array<{ counter: number; message: string }>>;
};

/** 真机自测用：统一 TAG，绝不传 token / 信封 / 请求体原文。 */
export function xpLog(event: string, detail: string, level: 'i' | 'w' | 'e' = 'i'): void {
  // 走原生 XpengLog 落盘（Android/data/<pkg>/files/xpcarinfo.log），而不再只 Log.i 进
  // logcat：logcat main 缓冲只覆盖十几分钟，2024-01-30 断网 10.5 小时那类问题等连上 adb
  // 时证据早被滚掉，mqtt/net 重连链路因此完全查不下去。XpengLog 同样会 Log.i（tag 前缀
  // Xpeng），日志照旧可在 logcat 看；tag 用 `mqtt`/`net`/`call`/`refresh`/`timer`，与原生
  // 的 Xpengmqtt/Xpengnet 同文件、可一起按 mqtt/net 过滤。
  Native.log(level, event, detail);
}

if (!Native) {
  throw new Error('XpengNet 原生模块未注册：检查 MainApplication 里的 add(XpengNetPackage())');
}

export const native = Native;

/**
 * 安全随机数的缓冲。
 *
 * 协议库取随机数是同步调用（信封 IV、握手随机数都在同步的签名流程里生成），而原生
 * 方法只能异步返回，所以这里向原生一次取一批（`SecureRandom`）放在缓冲里按需切分。
 * 每次发请求前由 `ensureSecureRandom()` 补满；缓冲不够时直接抛错，绝不退回
 * `Math.random()`。
 */
const RANDOM_POOL_BYTES = 4096;
/** 剩余低于这个数就异步补一批，正常使用中缓冲不会被取空。 */
const RANDOM_POOL_LOW_BYTES = 1024;
let randomPool: Uint8Array = new Uint8Array(0);
let randomPoolOffset = 0;
let randomPoolRefilling: Promise<void> | null = null;

async function refillRandomPool(): Promise<void> {
  // 只保留尚未用掉的部分，再拼上新取的一批。
  const rest = randomPool.subarray(randomPoolOffset);
  const fresh = base64Decode(await Native.randomBytes(RANDOM_POOL_BYTES));
  randomPool = new Uint8Array(rest.length + fresh.length);
  randomPool.set(rest, 0);
  randomPool.set(fresh, rest.length);
  randomPoolOffset = 0;
}

/** 发任何请求（HTTP / 需要新材料的蓝牙操作）之前调用：确保缓冲是满的。 */
export function ensureSecureRandom(): Promise<void> {
  // 缓冲还够用（余量高于低水位）时不补：否则每个请求都追加一批，缓冲会越积越多。
  if (randomPool.length - randomPoolOffset >= RANDOM_POOL_LOW_BYTES) return Promise.resolve();
  randomPoolRefilling ??= refillRandomPool().finally(() => { randomPoolRefilling = null; });
  return randomPoolRefilling;
}

function pooledRandomBytes(out: Uint8Array): Uint8Array {
  const left = randomPool.length - randomPoolOffset;
  if (out.length > left) {
    throw new Error('安全随机数缓冲不足：请求尚未准备好，请稍后重试');
  }
  out.set(randomPool.subarray(randomPoolOffset, randomPoolOffset + out.length));
  randomPoolOffset += out.length;
  if (left - out.length < RANDOM_POOL_LOW_BYTES) void ensureSecureRandom().catch(() => {});
  return out;
}

installSecureRandom(pooledRandomBytes);

const emitter = new NativeEventEmitter(NativeModules.XpengNet);

export interface MqttEvent {
  id: string;
  topic: string;
  payload: string;
}

export function onMqttMessage(cb: (e: MqttEvent) => void): () => void {
  // NativeEventEmitter 的监听签名是 (...args: readonly Object[])，这里收窄成具体事件
  const sub = emitter.addListener('xpeng-mqtt-message', (e) => cb(e as unknown as MqttEvent));
  return () => sub.remove();
}

export function onMqttDisconnect(cb: (e: { id: string; reason: string }) => void): () => void {
  const sub = emitter.addListener('xpeng-mqtt-disconnect', (e) =>
    cb(e as unknown as { id: string; reason: string }),
  );
  return () => sub.remove();
}

/** 原生 MQTT 断线退避计时器到点：参数是连接 id。 */
export function onMqttReconnectDue(cb: (e: { id: string }) => void): () => void {
  const sub = emitter.addListener('xpeng-mqtt-reconnect-due', (e) =>
    cb(e as unknown as { id: string }),
  );
  return () => sub.remove();
}

export interface NetworkChangeEvent {
  available: boolean;
  switched: boolean;
}

export function onNetworkChange(cb: (e: NetworkChangeEvent) => void): () => void {
  const sub = emitter.addListener('xpeng-network-change', (e) =>
    cb(e as unknown as NetworkChangeEvent),
  );
  return () => sub.remove();
}

/** 会话与偏好都存这里；键名集中在这几个常量里，避免拼错。 */
export const StorageKey = {
  session: 'session.v1',
  deviceId: 'device.id',
  lastRefresh: 'session.lastRefresh',
  theme: 'ui.theme',
  quickCommands: 'ui.quickCommands',
  proximity: 'ui.proximityAutoUnlock',
  proximityCalibration: 'ui.proximityCalibration',
  proximitySuppression: 'ui.proximitySuppression',
  /** 老 P7：本机已经用掉的服务端钥匙数据流水号。 */
  p7UsedKeys: 'ui.p7UsedKeys',
  /** 详细日志开关：打开后每轮 RSSI 与状态切换都落盘，便于排查判距问题。 */
  proximityVerboseLog: 'ui.proximityVerboseLog',
  /** 2x4 组件读的电量/续航快照，键名与原生 `WidgetSnapshot.KEY_SNAPSHOT` 一致。 */
  widgetSnapshot: 'widget.snapshot',
} as const;
