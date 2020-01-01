import { concat, toHex } from './bytes.ts';
import { crc32Init0, deriveAuth1Payload } from './ble.ts';
import type { BleTransport } from './ble-session.ts';

/**
 * 老 P7（车型代码 `ED`）的蓝牙钥匙协议。
 *
 * 与 P5 的 V2 路径相比有两处不同，均来自 2026-12 的实车抓包与运行时记录
 * （见 docs/research/p7-notes.md）：
 *
 * 1. 握手只有两步：交换 4 字节随机数，再发 `ef 01 10 + HMAC-MD5`。P5 的第三步
 *    （用校验码加密随机数）在 P7 上不存在，官方 App 对 P7 的「是否需要校验」返回否。
 * 2. 指令不是 `XPBKTH` 结构，而是「7 字节头 + 服务端签发的 180 字节数据 + 1 字节指令码」，
 *    数据原样发送，按 21 字节分片。
 */

/** P7 的指令码。两轮实测互相印证：先锁后解的一轮是 2、1，先解后锁的一轮是 1、2。 */
export const P7_CMD = { unlock: 0x01, lock: 0x02 } as const;

/** 指令 id → P7 指令码。P7 目前只验证过解锁和锁车。 */
const P7_COMMAND_CODES: Record<string, number> = {
  'door.unlock': P7_CMD.unlock,
  'door.lock': P7_CMD.lock,
  /** 钥匙启动：蓝牙解锁并带登录标识，只有蓝牙这一条路，不回退云端。 */
  'key.start': P7_CMD.unlock,
};

export function p7CommandCode(id: string): number | undefined {
  return P7_COMMAND_CODES[id];
}

/** 服务端签发数据的固定长度（实车 4 条指令全部如此）。 */
export const P7_TOKEN_LENGTH = 180;
/** 每片携带的数据字节数；前 8 片各 21 字节，第 9 片 20 字节。 */
const P7_CHUNK_DATA = 21;

/**
 * 组装 188 字节的指令体：
 * `00 b5 | CRC-32(数据+指令码) 大端 | 序号 | 数据(180) | 指令码`
 */
export function buildP7CommandBody(token: Uint8Array, commandCode: number, seq: number): Uint8Array {
  if (token.length !== P7_TOKEN_LENGTH) throw new Error(`P7 token must be ${P7_TOKEN_LENGTH} bytes`);
  if (commandCode < 0 || commandCode > 0xff || !Number.isInteger(commandCode)) {
    throw new Error('P7 command code must be a uint8');
  }
  if (seq < 1 || seq > 0xff || !Number.isInteger(seq)) throw new Error('P7 sequence must be 1..255');
  const payload = concat(token, [commandCode]);
  const crc = crc32Init0(payload);
  return concat([0x00, 0xb5], [(crc >>> 24) & 0xff, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff],
    [seq], payload);
}

/**
 * 把指令体拆成 `ed <片号> <长度> <数据>` 九片，片号从 `0x91` 到 `0x99`。
 * 原生层不做分包，一帧最多只能是 MTU 减 3 字节，所以分包在协议层完成。
 */
export function chunkP7Command(body: Uint8Array): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let index = 0x91;
  for (let offset = 0; offset < body.length; offset += P7_CHUNK_DATA) {
    const part = body.subarray(offset, offset + P7_CHUNK_DATA);
    frames.push(concat([0xed, index, part.length], part));
    index += 1;
  }
  return frames;
}

export interface P7CommandOptions {
  mac: string;
  /** 用于握手密钥派生的车辆蓝牙地址；与连接地址相同。 */
  keyMac: string;
  token: Uint8Array;
  commandCode: number;
  seq: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface P7CommandResult {
  /** 车辆应答里的结果字节（`ff 00 03 01 01 <code>` 的最后一字节）。 */
  code: number;
  commandCode: number;
}

type Waiter = { accept(data: Uint8Array): boolean; resolve(data: Uint8Array): void;
  reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

/** 一次操作一条连接：握手、发指令、等应答、断开。 */
export class P7BleSession {
  private waiter?: Waiter;
  private disconnected?: Error;

  private readonly transport: BleTransport;

  constructor(transport: BleTransport) {
    this.transport = transport;
  }

  async execute(options: P7CommandOptions): Promise<P7CommandResult> {
    const signal = options.signal;
    signal?.throwIfAborted();
    this.disconnected = undefined;
    const offData = this.transport.onData((data) => this.receive(data));
    const offDisconnect = this.transport.onDisconnect((reason) => {
      this.disconnected = new Error(`BLE disconnected: ${reason}`);
      this.fail(this.disconnected);
    });
    const abort = () => {
      this.disconnected = signal!.reason instanceof Error ? signal!.reason : new Error(String(signal!.reason));
      this.fail(this.disconnected);
    };
    signal?.addEventListener('abort', abort, { once: true });
    const timeout = options.timeoutMs ?? 6000;
    try {
      await this.transport.connect(options.mac);
      // 第一步：手机随机数，车辆回 4 字节随机数。车辆可能先推状态记录，只认 4 字节的那条。
      const appN = new Uint8Array(4);
      for (let i = 0; i < 4; i += 1) appN[i] = Math.floor(Math.random() * 256);
      const carN = await this.exchange(concat([0xef, 1, 4], appN), (data) => data.length === 4, timeout, signal);
      // 第二步：HMAC-MD5，密钥由车辆蓝牙地址派生。
      const auth = await this.exchange(concat([0xef, 1, 16], deriveAuth1Payload(appN, carN, options.keyMac)),
        (data) => data[0] === 0xff && data[1] === 0x00 && data[3] === 0x05, timeout, signal);
      // 成功应答是 `ff 00 03 05 01 00`；其余状态码按失败处理。
      if (auth[5] !== 0) throw new Error(`P7 authentication rejected: status ${toHex(auth)}`);
      let result: Uint8Array | undefined;
      const frames = chunkP7Command(buildP7CommandBody(options.token, options.commandCode, options.seq));
      const waiterInstalled = this.waitFor((data) => {
        if (data[0] === 0xff && data[1] === 0x00 && data[3] === 0x01) {
          result = data;
          return true;
        }
        return false;
      }, Math.max(timeout, 8000), signal);
      for (const frame of frames) {
        await this.transport.write(frame);
      }
      await waiterInstalled;
      const code = result![5];
      return { commandCode: options.commandCode, code };
    } finally {
      this.fail(new Error('P7 BLE operation finished'));
      signal?.removeEventListener('abort', abort);
      offData();
      offDisconnect();
      await this.transport.disconnect();
    }
  }

  private receive(data: Uint8Array): void {
    const pending = this.waiter;
    if (!pending) return;
    try {
      if (!pending.accept(data)) return;
      clearTimeout(pending.timer);
      this.waiter = undefined;
      pending.resolve(data);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private fail(error: Error): void {
    const pending = this.waiter;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.waiter = undefined;
    pending.reject(error);
  }

  private waitFor(accept: (data: Uint8Array) => boolean, timeoutMs: number,
    signal?: AbortSignal): Promise<Uint8Array> {
    signal?.throwIfAborted();
    if (this.disconnected) return Promise.reject(this.disconnected);
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('BLE response timeout')), timeoutMs);
      this.waiter = { accept, resolve, reject, timer };
    });
  }

  /** 先登记等待者再写入：应答可能早于写入回调到达。 */
  private async exchange(frame: Uint8Array, accept: (data: Uint8Array) => boolean, timeoutMs: number,
    signal?: AbortSignal): Promise<Uint8Array> {
    const response = this.waitFor(accept, timeoutMs, signal);
    await this.transport.write(frame).catch((error: Error) => { this.fail(error); throw error; });
    return response;
  }
}

/**
 * 一次性数据的本地池。
 *
 * 数据由服务端签发，每条只能用一次。取用即视为已消费：无论后续发送是否成功都不会归还，
 * 已用过的流水号会记进 `used`，避免同一台手机重复发送。
 */
export class P7TokenPool {
  private used = new Set<number>();

  constructor(used?: Iterable<number>) {
    for (const counter of used ?? []) this.used.add(counter);
  }

  usedCounters(): number[] {
    return [...this.used].sort((a, b) => a - b);
  }

  /** 取流水号最大的一条。官方 App 按从小到大的顺序消耗，从另一端取可以尽量晚与它相遇。 */
  take(messages: Iterable<{ counter: number; message: Uint8Array }>,
    ): { counter: number; seq: number; token: Uint8Array } {
    let best: { counter: number; message: Uint8Array } | undefined;
    for (const item of messages) {
      if (this.used.has(item.counter)) continue;
      if (item.message.length !== P7_TOKEN_LENGTH) continue;
      if (!best || item.counter > best.counter) best = item;
    }
    if (!best) throw new Error('P7 没有可用的钥匙数据');
    this.used.add(best.counter);
    const seq = (this.used.size % 0xfe) + 1;
    return { counter: best.counter, seq, token: best.message };
  }
}

/** 调试辅助：把一条抓包里的指令体还原成字段。 */
export function parseP7CommandBody(body: Uint8Array): { crc: number; seq: number; token: Uint8Array; commandCode: number } {
  if (body.length !== 188 || body[0] !== 0 || body[1] !== 0xb5) throw new Error('not a P7 command body');
  const crc = (body[2] << 24 | body[3] << 16 | body[4] << 8 | body[5]) >>> 0;
  return { crc, seq: body[6], token: body.subarray(7, 187), commandCode: body[187] };
}

/**
 * 每条指令之后紧跟的「登录标识」帧：`ec 11 <长度> | 00 08 | CRC-32(账号标识文本) | 00 | 文本`。
 *
 * 官方 App 在每条蓝牙指令后都会发这一帧（抓包中四次指令后各有一条，内容完全相同），
 * 对应它内部名为「登录标识参数」的函数，也就是数字钥匙页面里「解锁并登录大屏」的那一步。
 * 文本是用户 ID 加一位后缀；校验算法与指令体相同。
 */
export function buildP7LoginFrame(accountText: string): Uint8Array {
  // 纯 ASCII 文本（用户 ID 加一位后缀），逐字节编码，不依赖 TextEncoder。
  const text = Uint8Array.from(Array.from(accountText).map((ch) => ch.charCodeAt(0) & 0xff));
  if (text.length === 0 || text.length > 200) throw new Error('P7 login text must be 1..200 bytes');
  const crc = crc32Init0(text);
  const payload = concat([0x00, 0x08], [(crc >>> 24) & 0xff, (crc >>> 16) & 0xff, (crc >>> 8) & 0xff, crc & 0xff],
    [0x00], text);
  return concat([0xec, 0x11, payload.length], payload);
}

export type P7LinkState =
  | { kind: 'idle' }
  | { kind: 'connecting' }
  | { kind: 'connected' }
  | { kind: 'backoff'; retryInMs: number; attempts: number };

export interface P7ExecuteOptions {
  token: Uint8Array;
  commandCode: number;
  seq: number;
  /** 登录标识文本，紧跟在指令后发送。 */
  accountText: string;
  timeoutMs?: number;
}

/**
 * P7 的常驻连接：连上后立即握手，断开后按退避自动重连。
 *
 * P7 的握手不消耗一次性数据（密钥只由车辆蓝牙地址决定），所以重连后可以直接重新握手，
 * 不需要像 P5 那样每轮重新取材料。
 */
export class P7BleLink {
  private transport: BleTransport;
  private onState: (state: P7LinkState) => void;
  private state: P7LinkState = { kind: 'idle' };
  private held = false;
  private mac = '';
  private attempts = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private waiter?: Waiter;
  private offData?: () => void;
  private offDisconnect?: () => void;
  private connecting?: Promise<void>;

  constructor(transport: BleTransport, onState: (state: P7LinkState) => void) {
    this.transport = transport;
    this.onState = onState;
  }

  get current(): P7LinkState {
    return this.state;
  }

  get connected(): boolean {
    return this.state.kind === 'connected';
  }

  private set(state: P7LinkState) {
    this.state = state;
    this.onState(state);
  }

  /** 开始保持与车辆的连接，直到 `release()`。车辆不在范围时会一直按退避重试。 */
  hold(mac: string): void {
    this.mac = mac;
    this.held = true;
    this.attempts = 0;
    void this.ensureConnected();
  }

  release(): void {
    this.held = false;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.offData?.();
    this.offDisconnect?.();
    this.offData = this.offDisconnect = undefined;
    this.fail(new Error('P7 link released'));
    this.set({ kind: 'idle' });
    void this.transport.disconnect().catch(() => {});
  }

  /** 已连接则直接返回，否则建连并握手。 */
  ensureConnected(): Promise<void> {
    if (this.connected) return Promise.resolve();
    this.connecting ??= this.connect().finally(() => { this.connecting = undefined; });
    return this.connecting;
  }

  private async connect(): Promise<void> {
    this.set({ kind: 'connecting' });
    this.offData?.();
    this.offData = this.transport.onData((data) => this.receive(data));
    this.offDisconnect?.();
    this.offDisconnect = this.transport.onDisconnect((reason) => {
      if (!this.held) return;
      this.fail(new Error(`BLE disconnected: ${reason}`));
      this.scheduleReconnect();
    });
    try {
      await this.transport.connect(this.mac);
      const timeout = 6000;
      const appN = new Uint8Array(4);
      for (let i = 0; i < 4; i += 1) appN[i] = Math.floor(Math.random() * 256);
      const carN = await this.exchange(concat([0xef, 1, 4], appN), (data) => data.length === 4, timeout);
      const auth = await this.exchange(concat([0xef, 1, 16], deriveAuth1Payload(appN, carN, this.mac)),
        (data) => data[0] === 0xff && data[1] === 0x00 && data[3] === 0x05, timeout);
      if (auth[5] !== 0) throw new Error(`P7 authentication rejected: status ${toHex(auth)}`);
      this.attempts = 0;
      this.set({ kind: 'connected' });
    } catch (error) {
      if (!this.held) return;
      this.scheduleReconnect();
      throw error;
    }
  }

  private scheduleReconnect(): void {
    if (!this.held || this.timer) return;
    const delay = Math.min(1000 * 2 ** this.attempts, 10000);
    this.attempts += 1;
    this.set({ kind: 'backoff', retryInMs: delay, attempts: this.attempts });
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.ensureConnected().catch(() => {});
    }, delay);
  }

  /** 在已握手的连接上发送指令，紧跟登录标识，然后等待车辆应答。 */
  async execute(options: P7ExecuteOptions): Promise<P7CommandResult> {
    await this.ensureConnected();
    const timeout = Math.max(options.timeoutMs ?? 8000, 8000);
    let result: Uint8Array | undefined;
    const waiterInstalled = this.waitFor((data) => {
      if (data[0] === 0xff && data[1] === 0x00 && data[3] === 0x01) {
        result = data;
        return true;
      }
      return false;
    }, timeout);
    for (const frame of chunkP7Command(buildP7CommandBody(options.token, options.commandCode, options.seq))) {
      await this.transport.write(frame);
    }
    await this.transport.write(buildP7LoginFrame(options.accountText));
    await waiterInstalled;
    return { commandCode: options.commandCode, code: result![5] };
  }

  private receive(data: Uint8Array): void {
    const pending = this.waiter;
    if (!pending) return;
    try {
      if (!pending.accept(data)) return;
      clearTimeout(pending.timer);
      this.waiter = undefined;
      pending.resolve(data);
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private fail(error: Error): void {
    const pending = this.waiter;
    if (!pending) return;
    clearTimeout(pending.timer);
    this.waiter = undefined;
    pending.reject(error);
  }

  private waitFor(accept: (data: Uint8Array) => boolean, timeoutMs: number): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error('BLE response timeout')), timeoutMs);
      this.waiter = { accept, resolve, reject, timer };
    });
  }

  private async exchange(frame: Uint8Array, accept: (data: Uint8Array) => boolean,
    timeoutMs: number): Promise<Uint8Array> {
    const response = this.waitFor(accept, timeoutMs);
    await this.transport.write(frame).catch((error: Error) => { this.fail(error); throw error; });
    return response;
  }
}
