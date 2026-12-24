// 古い IP の記録を消す処理の単体テスト。
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanupIpRecords } from "./ip-cleanup.mjs";
import { ipRateLimited, dailyCapReached } from "./ratelimit.mjs";

const NOW = Date.parse("2026-12-24T00:00:00Z");
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

// 値を本物と同じく文字列で持つ Blobs のフェイク（壊れた JSON を再現するため）。条件付き書き込みは再現しない。
function makeTextStore(entries = {}, pageSize = 1000) {
  const map = new Map(Object.entries(entries).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return {
    map,
    async get(key) {
      return map.get(key) ?? null;
    },
    async getWithMetadata(key) {
      return map.has(key) ? { data: JSON.parse(map.get(key)), etag: map.get(key), metadata: {} } : null;
    },
    async setJSON(key, value) {
      map.set(key, JSON.stringify(value));
      return { modified: true };
    },
    async delete(key) {
      map.delete(key);
    },
    async *list({ prefix }) {
      const keys = [...map.keys()].filter((k) => k.startsWith(prefix));
      for (let i = 0; i < keys.length; i += pageSize) {
        yield { blobs: keys.slice(i, i + pageSize).map((key) => ({ key, etag: "e" })), directories: [] };
      }
    },
  };
}

test("枠(10分)を過ぎた記録だけを消し、枠内の記録と日次カウンタは残す", async () => {
  const store = makeTextStore({
    "ip:203.0.113.1": { t: [NOW - 200 * DAY] },
    "ip:2001:db8:1:2": { t: [NOW - 10 * MIN] },
    "ip:203.0.113.2": { t: [NOW - DAY, NOW - 10 * MIN + 1] },
    "day:2026-05-27": { c: 12 },
  });
  const r = await cleanupIpRecords(store, { now: NOW });
  assert.deepEqual([...store.map.keys()], ["ip:203.0.113.2", "day:2026-05-27"]);
  assert.deepEqual(r, { deleted: 2, kept: 1, failed: 0, stopped: null, errorNames: [] });
});

test("利用時刻を読み取れない壊れた記録と、遠い未来の時刻の記録は消す", async () => {
  const store = makeTextStore({
    "ip:1": "{こわれた",
    "ip:2": "null",
    "ip:3": { t: "x" },
    "ip:4": { t: [] },
    "ip:5": { t: [null, "abc"] },
    "ip:6": { t: [NOW + DAY] },
  });
  const r = await cleanupIpRecords(store, { now: NOW });
  assert.equal(store.map.size, 0);
  assert.equal(r.deleted, 6);
});

test("複数ページにまたがる件数でも全件を処理する", async () => {
  const entries = Object.fromEntries(Array.from({ length: 2500 }, (_, i) => [`ip:${i}`, { t: [NOW - DAY] }]));
  const store = makeTextStore(entries);
  const r = await cleanupIpRecords(store, { now: NOW });
  assert.equal(store.map.size, 0);
  assert.equal(r.deleted, 2500);
});

test("一部の読み取り・削除が失敗しても残りを処理し、失敗した記録は次回に消える", async () => {
  const store = makeTextStore({ "ip:1": { t: [0] }, "ip:2": { t: [0] }, "ip:3": { t: [0] } });
  const { get, delete: del } = store;
  store.get = async (k) => (k === "ip:1" ? Promise.reject(new TypeError("/ip:1")) : get(k));
  store.delete = async (k) => (k === "ip:2" ? Promise.reject(new TypeError("/ip:2")) : del(k));
  const r = await cleanupIpRecords(store, { now: NOW });
  assert.deepEqual([...store.map.keys()], ["ip:1", "ip:2"]);
  assert.deepEqual(r, { deleted: 1, kept: 0, failed: 2, stopped: null, errorNames: ["TypeError"] });

  Object.assign(store, { get, delete: del });
  await cleanupIpRecords(store, { now: NOW });
  assert.equal(store.map.size, 0);
});

test("一覧の取得が途中で失敗したら、そこまでの分を消して理由を返す", async () => {
  const store = makeTextStore({ "ip:1": { t: [0] } });
  const { list } = store;
  store.list = async function* (o) {
    yield* list(o);
    throw new Error("list down");
  };
  const r = await cleanupIpRecords(store, { now: NOW });
  assert.equal(store.map.size, 0);
  assert.equal(r.stopped, "list");
  assert.deepEqual(r.errorNames, ["Error"]);
});

test("1 件の応答が返らなくても失敗に数えて次のページへ進み、遅れて届いた応答では消さない", async () => {
  const store = makeTextStore({ "ip:1": { t: [0] }, "ip:2": { t: [0] }, "ip:3": { t: [0] } }, 1);
  const { get } = store;
  let respondLate;
  store.get = (k) => (k === "ip:1" ? new Promise((resolve) => (respondLate = resolve)) : get(k));
  const r = await cleanupIpRecords(store, { now: NOW, recordTimeoutMs: 20 });
  assert.deepEqual(r, { deleted: 2, kept: 0, failed: 1, stopped: null, errorNames: ["TimeoutError"] });

  respondLate(JSON.stringify({ t: [0] }));
  await new Promise(setImmediate);
  assert.deepEqual([...store.map.keys()], ["ip:1"]);
});

test("一覧の応答が返らなくても制限時間で切り上げる", async () => {
  const store = makeTextStore();
  store.list = () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) });
  const r = await cleanupIpRecords(store, { now: NOW, listTimeoutMs: 20 });
  assert.equal(r.stopped, "list");
  assert.deepEqual(r.errorNames, ["TimeoutError"]);
});

test("件数が多く時間内に終わらなければ切り上げ、続きは次回に消す", async () => {
  const entries = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`ip:${i}`, { t: [0] }]));
  const store = makeTextStore(entries);
  const { get } = store;
  store.get = async (k) => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return get(k);
  };
  const first = await cleanupIpRecords(store, { now: NOW, timeBudgetMs: 30 });
  assert.equal(first.stopped, "time");
  assert.ok(first.deleted > 0 && store.map.size > 0);
  await cleanupIpRecords(store, { now: NOW });
  assert.equal(store.map.size, 0);
});

test("掃除の前後で、連打の制限と日次カウンタは続きから働く", async () => {
  const store = makeTextStore();
  for (let i = 0; i < 10; i++) assert.equal(await ipRateLimited("203.0.113.9", NOW, store), false);
  await dailyCapReached({ now: NOW, store });
  await cleanupIpRecords(store, { now: NOW + MIN });
  assert.equal(await ipRateLimited("203.0.113.9", NOW + MIN, store), true);
  assert.equal(JSON.parse(store.map.get("day:2026-12-24")).c, 1);
});

test("読み取りと削除の間に同じ IP が利用しても、次の利用から上限まで数え直す", async () => {
  const store = makeTextStore({ "ip:203.0.113.9": { t: [NOW - DAY] } });
  const { delete: del } = store;
  store.delete = async (k) => {
    await ipRateLimited("203.0.113.9", NOW, store);
    await del(k);
  };
  await cleanupIpRecords(store, { now: NOW });
  for (let i = 0; i < 10; i++) assert.equal(await ipRateLimited("203.0.113.9", NOW, store), false);
  assert.equal(await ipRateLimited("203.0.113.9", NOW, store), true);
});
