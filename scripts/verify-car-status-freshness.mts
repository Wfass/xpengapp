import { test } from 'node:test';
import assert from 'node:assert/strict';
import { acceptPush, IPUSH_WINDOW_MS, SEEN_PUSH_LIMIT, statusReplySettles } from '../packages/protocol/src/status-freshness.ts';

/** 一次查询回执 + 随后到达的推送，按 2024-01-18 PILE_DIAG 实测时序。 */
function seen(ids: string[] = []): Set<string> {
  return new Set(ids);
}

test('a query reply is always accepted', () => {
  assert.equal(acceptPush({ isReply: true, msgId: 'm1', now: 0, ignoreUntil: 0, seen: seen() }), true);
  // 即使在忽略窗口内，回执也照样采纳（它才是权威快照）。
  assert.equal(acceptPush({ isReply: true, msgId: 'm1', now: 500, ignoreUntil: 1000, seen: seen() }), true);
});

test('a push inside the window after the reply is dropped', () => {
  // 实测：回执 01:59:59.398，旧快照 02:00:02.587（+3.19 s）。
  const replyAt = 1_000_000;
  assert.equal(
    acceptPush({ isReply: false, msgId: 'old', now: replyAt + 3_190, ignoreUntil: replyAt + IPUSH_WINDOW_MS, seen: seen() }),
    false,
  );
});

test('the window covers the measured 3.19s late snapshot', () => {
  assert.ok(IPUSH_WINDOW_MS > 3_190, `window ${IPUSH_WINDOW_MS}ms must exceed the measured 3190ms`);
});

test('a push after the window is accepted', () => {
  const replyAt = 1_000_000;
  assert.equal(
    acceptPush({ isReply: false, msgId: 'new', now: replyAt + IPUSH_WINDOW_MS + 1, ignoreUntil: replyAt + IPUSH_WINDOW_MS, seen: seen() }),
    true,
  );
});

test('the same msg_id is never applied twice, even after the window', () => {
  const s = seen();
  const first = acceptPush({ isReply: false, msgId: 'n1', now: 0, ignoreUntil: 0, seen: s });
  assert.equal(first, true);
  // 同一 msg_id 重放：晚一分钟也不采纳。
  assert.equal(acceptPush({ isReply: false, msgId: 'n1', now: 60_000, ignoreUntil: 0, seen: s }), false);
});

test('an empty msg_id is not deduped away', () => {
  const s = seen();
  assert.equal(acceptPush({ isReply: false, msgId: '', now: 0, ignoreUntil: 0, seen: s }), true);
  assert.equal(acceptPush({ isReply: false, msgId: '', now: 1, ignoreUntil: 0, seen: s }), true);
});

test('the dedup set is bounded', () => {
  const s = seen();
  for (let i = 0; i < SEEN_PUSH_LIMIT; i++) {
    assert.equal(acceptPush({ isReply: false, msgId: `id-${i}`, now: 0, ignoreUntil: 0, seen: s }), true);
  }
  assert.ok(s.size <= SEEN_PUSH_LIMIT);
  // 溢出后仍能继续采纳新 id（清空是丢历史，不是卡死）。
  assert.equal(acceptPush({ isReply: false, msgId: 'after', now: 0, ignoreUntil: 0, seen: s }), true);
});

// ── 两段回执：确认帧不得终结等待（2024-01-31 实测，全天 1117 次续期失败）──
//
// work/live/p2-probe.jsonl 前两帧，msg_ref 同为 102389771179479664076577：
//   0.942s  code=200 只有 digital_vehicle、无 instant
//   1.110s  code=200 带 instant/interval
// 旧实现第一段就 resolve(null) 并删 pending，第二段永远配不上。

test('st=19 的确认帧（无 instant）不终结等待', () => {
  // 现场第一帧原样：code=200、只有 digital_vehicle。
  assert.equal(statusReplySettles({
    ok: true,
    echo: { msg: '成功', code: 200, digital_vehicle: { ota: '{}' } },
  }), false);
});

test('st=19 的完整快照（带 instant）终结等待', () => {
  // 现场第二帧原样：同一 msg_ref、带 instant/interval。
  assert.equal(statusReplySettles({
    ok: true,
    echo: { msg: '成功', code: 200, instant: {}, interval: {}, digital_vehicle: {} },
  }), true);
});

test('真失败仍然终结：不能让一次错回执把等待挂到超时', () => {
  assert.equal(statusReplySettles({ ok: false, echo: { code: 500 } }), true);
  assert.equal(statusReplySettles({ ok: true, echo: null }), true);
  assert.equal(statusReplySettles({ ok: true, echo: undefined }), true);
});

test('2024-01-31 现场复现：两段到达后必须拿到状态，而不是 null', () => {
  // 按真实顺序喂两段：第一段不终结，第二段才终结。
  const frames = [
    { ok: true, echo: { msg: '成功', code: 200, digital_vehicle: { drive: {} } } },
    { ok: true, echo: { msg: '成功', code: 200, instant: { seat: { driver_seat_state: 0 } }, interval: {} } },
  ];
  let settledAt = -1;
  let resolved: unknown = null;
  for (let i = 0; i < frames.length; i++) {
    if (statusReplySettles(frames[i])) {
      settledAt = i;
      resolved = frames[i].echo;
      break; // 旧实现会在 i=0 处停下并 resolve(null)
    }
  }
  assert.equal(settledAt, 1, '必须等到第二段（带 instant）才终结');
  assert.ok((resolved as { instant?: unknown }).instant, '拿到的必须是带 instant 的真快照');
});
