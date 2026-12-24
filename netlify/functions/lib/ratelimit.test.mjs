// 依存ゼロの単体テスト。レート制限／日次キャップの判定・I/O ラッパ（fail 挙動）を検証する。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateIpWindow,
  evaluateDailyCap,
  ipBucket,
  jstDateKey,
  ipRateLimited,
  checkDailyCap,
} from "./ratelimit.mjs";

// 最小の Blobs フェイク。条件付き書き込みは再現しない（本物のクライアントを使う ratelimit-blobs.test.mjs で確かめる）。
function makeFakeStore() {
  const map = new Map(); // key -> { data, etag }
  let seq = 0;
  return {
    map,
    async getWithMetadata(key) {
      const e = map.get(key);
      return e ? { data: e.data, etag: e.etag, metadata: {} } : null;
    },
    async set(key, text) {
      const etag = `e${++seq}`;
      map.set(key, { data: JSON.parse(text), etag });
      return { modified: true, etag };
    },
  };
}

const throwingStore = {
  async getWithMetadata() {
    throw new Error("blobs down");
  },
  async set() {
    throw new Error("blobs down");
  },
};

test("evaluateIpWindow: 上限内は limited:false、超過で true", () => {
  let state;
  const now = 1_000_000;
  for (let i = 0; i < 10; i++) {
    const r = evaluateIpWindow(state, now, 600_000, 10);
    assert.equal(r.limited, false);
    state = r.timestamps;
  }
  assert.equal(evaluateIpWindow(state, now, 600_000, 10).limited, true);
});

test("evaluateIpWindow: ウィンドウ外の古い記録は除外される", () => {
  const first = evaluateIpWindow(undefined, 0, 600_000, 10);
  assert.equal(first.limited, false);
  // 10分(600,000ms)後は前回分が窓外になり、再びカウント1
  const second = evaluateIpWindow(first.timestamps, 600_001, 600_000, 10);
  assert.equal(second.limited, false);
  assert.equal(second.timestamps.length, 1);
});

test("evaluateIpWindow: 枠の長さ以上に未来の時刻は壊れた値として数えない", () => {
  const r = evaluateIpWindow(Array(10).fill(600_001), 0, 600_000, 10);
  assert.deepEqual(r, { limited: false, timestamps: [0] });
});

test("evaluateIpWindow: 保存配列は max+1 件で頭打ちになる", () => {
  let state;
  const now = 1000;
  for (let i = 0; i < 50; i++) state = evaluateIpWindow(state, now, 600_000, 10).timestamps;
  assert.ok(state.length <= 11, `expected <=11, got ${state.length}`);
});

test("evaluateDailyCap: 上限到達で limited:true、カウントは加算される", () => {
  let count = 0;
  for (let i = 0; i < 3; i++) {
    const r = evaluateDailyCap(count, 3);
    assert.equal(r.limited, false);
    count = r.count;
  }
  const over = evaluateDailyCap(count, 3);
  assert.equal(over.limited, true);
  assert.equal(over.count, 4);
});

test("evaluateDailyCap: 未初期化(null/undefined)は 1 から数える", () => {
  assert.deepEqual(evaluateDailyCap(null, 250), { limited: false, count: 1 });
  assert.deepEqual(evaluateDailyCap(undefined, 250), { limited: false, count: 1 });
});

test("ipBucket: IPv6 は /64 概算に丸め、同一 /64 は同じバケツ。IPv4 はそのまま", () => {
  assert.equal(ipBucket("203.0.113.5"), "203.0.113.5");
  assert.equal(ipBucket("2001:db8:1:2:3:4:5:6"), ipBucket("2001:db8:1:2:ffff:ffff:ffff:ffff"));
  assert.notEqual(ipBucket("2001:db8:1:2:3:4:5:6"), ipBucket("2001:db8:1:3:3:4:5:6"));
});

test("jstDateKey: JST 0時境界で日付が変わる（UTC ではなく）", () => {
  // 2026-05-26 14:59 UTC = 2026-05-26 23:59 JST → まだ 26 日
  assert.equal(jstDateKey(Date.parse("2026-05-26T14:59:00Z")), "2026-05-26");
  // 2026-05-26 15:00 UTC = 2026-05-27 00:00 JST → 27 日に切り替わる
  assert.equal(jstDateKey(Date.parse("2026-05-26T15:00:00Z")), "2026-05-27");
});

test("ipRateLimited: 同一IPは上限(既定10)まで通し、超過で true（Blobs共有を再現）", async () => {
  const store = makeFakeStore();
  const now = 1_000_000;
  for (let i = 0; i < 10; i++) {
    assert.equal(await ipRateLimited("9.9.9.9", now, store), false);
  }
  assert.equal(await ipRateLimited("9.9.9.9", now, store), true);
});

test("ipRateLimited: IP 不明は Blobs を触らず false", async () => {
  assert.equal(await ipRateLimited("", Date.now(), throwingStore), false);
});

test("ipRateLimited: Blobs 障害時は fail-open（false=通す）", async () => {
  assert.equal(await ipRateLimited("1.2.3.4", Date.now(), throwingStore), false);
});

test("checkDailyCap: 上限超過で limited（既定250を大きく超える初期値で確認）", async () => {
  const store = makeFakeStore();
  store.map.set(`day:${jstDateKey(Date.now())}`, { data: { c: 99_999 }, etag: "x" });
  assert.equal(await checkDailyCap({ store }), "limited");
});

test("checkDailyCap: Blobs 障害は既定で fail-closed（上限とは別の unavailable）", async () => {
  assert.equal(await checkDailyCap({ store: throwingStore }), "unavailable");
});

test("書き込みの通信が失敗したときは、日次キャップは止め、IP ごとの制限は通す", async () => {
  const store = { getWithMetadata: async () => null, set: () => Promise.reject(new TypeError("fetch failed")) };
  assert.equal(await checkDailyCap({ store }), "unavailable");
  assert.equal(await ipRateLimited("1.2.3.4", Date.now(), store), false);
});

test("checkDailyCap: 上限を超えた回数を読めていれば、書き込みの通信が失敗しても limited", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const warn = t.mock.method(console, "warn", () => {});
  const store = {
    getWithMetadata: async () => ({ data: { c: 250 }, etag: "x" }),
    set: () => Promise.reject(new TypeError("fetch failed")),
  };
  assert.equal(await checkDailyCap({ store }), "limited");
  assert.equal(error.mock.callCount(), 0);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [["[convert] 上限到達後の回数を保存できなかった:", "TypeError"]]);
});

test("checkDailyCap: ローカル開発の Blobs 障害だけは通す（ok）", async () => {
  assert.equal(await checkDailyCap({ localDev: true, store: throwingStore }), "ok");
});

test("ipRateLimited: 競合が続いて保存できなかったときのログに IP アドレスを出さない", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  t.mock.method(Math, "random", () => 0); // 再試行の待ち時間を 0 にする
  const store = makeFakeStore();
  store.set = async () => ({ modified: false });
  await ipRateLimited("203.0.113.5", Date.now(), store);
  assert.equal(warn.mock.callCount(), 1);
  assert.doesNotMatch(warn.mock.calls[0].arguments.join(" "), /203\.0\.113\.5/);
});

test("ipRateLimited: Blobs 障害のログにエラー本文（URL = IP アドレスを含み得る）を出さない", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const store = { getWithMetadata: () => Promise.reject(new TypeError("GET /ip:203.0.113.5")) };
  assert.equal(await ipRateLimited("203.0.113.5", Date.now(), store), false);
  assert.match(error.mock.calls[0].arguments.map(String).join(" "), /TypeError/);
  assert.doesNotMatch(error.mock.calls[0].arguments.map(String).join(" "), /203\.0\.113\.5/);
});
