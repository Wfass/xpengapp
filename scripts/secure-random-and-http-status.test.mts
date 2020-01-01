/**
 * 回归用例：协议库的随机数必须来自密码学安全随机源；HTTP 状态码必须先于业务码被检查。
 *
 * 纯离线：HTTP 用假实现，随机源用注入的确定性实现，不触碰网络与车辆。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, XpApi, type CallResult } from '../packages/protocol/src/api.ts';
import type { HttpClient, HttpResponse } from '../packages/protocol/src/http.ts';
import { base64Decode, installSecureRandom, randomBytes, uuid4 } from '../packages/protocol/src/bytes.ts';
import { buildAuth } from '../packages/protocol/src/sign.ts';

function fakeHttp(status: number, body: string): HttpClient & { calls: number } {
  const client = {
    calls: 0,
    async post(): Promise<HttpResponse> {
      client.calls += 1;
      return { status, body, setCookie: [] };
    },
  };
  return client;
}

test('randomBytes comes from the installed secure source, byte for byte', () => {
  const source = new Uint8Array(64).map((_, i) => (i * 7 + 3) & 0xff);
  let offset = 0;
  installSecureRandom((out) => {
    out.set(source.subarray(offset, offset + out.length));
    offset += out.length;
    return out;
  });
  assert.deepEqual([...randomBytes(4)], [...source.subarray(0, 4)]);
  assert.deepEqual([...randomBytes(12)], [...source.subarray(4, 16)]);
  installSecureRandom((out) => out.fill(0xa5));
  assert.deepEqual([...randomBytes(3)], [0xa5, 0xa5, 0xa5]);
});

test('randomBytes refuses to fall back to a predictable source', () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    // 没有 WebCrypto、也没有注入时：必须抛错，而不是退回 Math.random。
    installSecureRandom(undefined as unknown as (out: Uint8Array) => Uint8Array);
    assert.throws(() => randomBytes(4), /secure RNG not installed/);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'crypto', saved);
  }
});

test('the GCM IV of a request envelope is the secure random output', () => {
  installSecureRandom((out) => out.fill(0x5a));
  const key = new Uint8Array(16).fill(1);
  const auth = buildAuth({ deviceId: 'd'.repeat(32), keyIndex: 7, key, plain: 'x', tsMs: 1 });
  const raw = base64Decode(auth);
  // 布局：XA(2) ver(1) idx(1) devlen(1) deviceId(32) nonceLen(1) ts(8) ivLen(1) iv(12)
  const ivLen = raw[2 + 1 + 1 + 1 + 32 + 1 + 8];
  const iv = raw.subarray(2 + 1 + 1 + 1 + 32 + 1 + 8 + 1, 2 + 1 + 1 + 1 + 32 + 1 + 8 + 1 + ivLen);
  assert.equal(ivLen, 12);
  assert.deepEqual([...iv], new Array(12).fill(0x5a));
  // uuid 的 16 个字节同样取自安全源（版本位与变体位按 RFC 4122 覆盖）。
  assert.equal(uuid4(), '5a5a5a5a-5a5a-4a5a-9a5a-5a5a5a5a5a5a');
});

test('uuid4 keeps the RFC 4122 version and variant bits', () => {
  installSecureRandom((out) => out.fill(0xff));
  const id = uuid4();
  assert.equal(id.length, 36);
  assert.equal(id[14], '4');
  assert.ok('89ab'.includes(id[19]));
});

test('XpApi reports non-2xx gateway responses as ApiError with the HTTP status', async () => {
  const api = new XpApi(fakeHttp(502, '<html>bad gateway</html>'));
  await assert.rejects(() => api.keys('d'.repeat(32)), (error: unknown) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.code, 502);
    return true;
  });
});

test('XpApi surfaces a non-2xx JSON body instead of passing it on as a business response', async () => {
  // 已取好池，post() 不必再调 keys()：两次调用的状态码分别是 429 与 200。
  const http = fakeHttp(429, '{"message":"rate limited"}');
  const api = new XpApi(http);
  const pool = { 7: new Uint8Array(16) };

  const call = () => api.post('apps.xiaopeng.com', '/biz/v5/x', 'd'.repeat(32), '{}', { pool });
  await assert.rejects(call, (error: unknown) => error instanceof ApiError && error.code === 429);
});

test('a 2xx response with a business code still reaches the caller unchanged', async () => {
  const api = new XpApi(fakeHttp(200, '{"code":12010101,"desc":"登录状态已过期"}'));
  const res: CallResult = await api.post('apps.xiaopeng.com', '/biz/v5/x', 'd'.repeat(32), '{}', {
    pool: { 7: new Uint8Array(16) },
  });
  assert.equal(res.json.code, 12010101);
  await assert.rejects(() => api.call('/biz/v5/x', {
    deviceId: 'd'.repeat(32),
    pool: { 7: new Uint8Array(16) },
  }), (error: unknown) => error instanceof ApiError && error.code === 12010101);
});
