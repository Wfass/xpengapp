import { base64Decode } from '@xpeng/protocol/src/bytes';
import { P7BleLink, P7TokenPool, type P7LinkState } from '@xpeng/protocol/src/ble-p7';
import { BleOutOfRangeError, NativeBleTransport, bleLink } from './ble';
import { native, StorageKey, xpLog } from './native';

/**
 * 老 P7 的蓝牙钥匙（车型代码 `ED`）。
 *
 * 与 P5 的 V2 路径分开实现：握手两步、指令由服务端签发的 180 字节数据原样发送，
 * 每条指令后紧跟一帧登录标识。登录后保持一条已握手的常驻连接，官方 App 在数字钥匙
 * 页面显示的「已连接」就是这个状态。
 *
 * 钥匙数据目前来自官方 App 已经领到的那一批（读取需要 root），因为续领数据的服务器
 * 接口还没有定位；接口明确后只需替换 `loadMessages`。
 */

/** 车辆蓝牙模块的广播名前缀，后面紧跟不带冒号的蓝牙地址。 */
const ADVERTISED_PREFIX = 'XPED-';

let cachedMac: string | undefined;
let pool: P7TokenPool | undefined;
let link: P7BleLink | undefined;
let onState: ((state: P7LinkState) => void) | undefined;
let accountText = '';

async function poolWithHistory(): Promise<P7TokenPool> {
  if (pool) return pool;
  let used: number[] = [];
  try {
    const saved = await native.storageGet(StorageKey.p7UsedKeys);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (Array.isArray(parsed)) used = parsed.filter((v): v is number => typeof v === 'number');
    }
  } catch {
    // 读不出历史就当没用过：最多让一条已消费的数据再发一次，车端会拒绝。
  }
  pool = new P7TokenPool(used);
  return pool;
}

/**
 * 找到车辆的蓝牙地址。车辆在广播里不声明钥匙服务，只能按广播名 `XPED-<地址>` 找；
 * 找到后缓存在本次进程内，后续直接连。
 */
export async function findP7Mac(timeoutMs = 4000): Promise<string> {
  if (cachedMac) return cachedMac;
  const devices = await bleLink.scan(timeoutMs);
  const car = devices.find((device) => (device.name ?? '').toUpperCase().startsWith(ADVERTISED_PREFIX));
  if (!car) throw new BleOutOfRangeError('车辆不在蓝牙范围内');
  cachedMac = car.mac;
  return car.mac;
}

/** 读取可用的钥匙数据：官方 App 数据库里的全部记录，扣掉本机已经用过的流水号。 */
async function loadMessages(): Promise<Array<{ counter: number; message: Uint8Array }>> {
  const rows = await native.readP7KeyMessages();
  return rows.map((row) => ({ counter: row.counter, message: base64Decode(row.message) }));
}

function currentLink(): P7BleLink {
  link ??= new P7BleLink(new NativeBleTransport(), (state) => onState?.(state));
  return link;
}

/** 车辆加载后调用：开始保持与车辆的连接。找不到车时不报错，发指令时会再试。 */
const HOLD_ATTEMPTS = 12;
const HOLD_RETRY_MS = 5000;

/**
 * 开始保持与车辆的连接。
 *
 * 启动后头几秒蓝牙可能还没就绪，车辆也可能暂时不在广播，所以失败后间隔重试，
 * 而不是放弃。每次重试只花一轮扫描（几秒），找不到就等下一轮。
 */
export async function holdP7(uid: string): Promise<void> {
  accountText = `${uid}1`;
  for (let attempt = 1; attempt <= HOLD_ATTEMPTS; attempt += 1) {
    try {
      // 扫描和连接都属于「附近设备」权限；P7 之前的版本不用蓝牙，所以这里可能是首次申请。
      const permission = await bleLink.permissions();
      if (!permission.granted) await bleLink.requestPermissions();
      currentLink().hold(await findP7Mac());
      return;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (attempt === HOLD_ATTEMPTS) xpLog('ble', `P7 hold gave up: ${reason}`, 'i');
      await new Promise<void>((resolve) => setTimeout(resolve, HOLD_RETRY_MS));
    }
  }
}

/** 应用回到前台时调用：连接没有建立就重新尝试。 */
export function retryP7Hold(): void {
  if (!accountText || currentLink().connected) return;
  void holdP7(accountText.slice(0, -1));
}

/** 发送一条 P7 蓝牙指令。`commandCode` 见协议库的 `P7_CMD`。 */
export async function executeP7(commandCode: number): Promise<{ code: number }> {
  const tokenPool = await poolWithHistory();
  const { counter, seq, token } = tokenPool.take(await loadMessages());
  await native.storageSet(StorageKey.p7UsedKeys, JSON.stringify(tokenPool.usedCounters()));
  xpLog('ble', `P7 command ${commandCode} with key message #${counter} (seq ${seq})`, 'i');
  const result = await currentLink().execute({ token, commandCode, seq, accountText });
  xpLog('ble', `P7 command ${commandCode} result code ${result.code}`, 'i');
  return result;
}

/** 清掉缓存的地址、已用记录和连接（切换账号或车辆时调用）。 */
export function resetP7(): void {
  cachedMac = undefined;
  pool = undefined;
  link?.release();
  link = undefined;
}

/** 界面状态的订阅入口，由蓝牙模块在初始化时设置。 */
export function setP7StateListener(listener: (state: P7LinkState) => void): void {
  onState = listener;
}
