// レート制限と Blobs の結合テスト。本物の @netlify/blobs を使い、通信先（fetch）だけを手元の偽物に替える。
// 偽の store を使う ratelimit.test.mjs では、クライアントが条件を実際に送るかを確かめられない（issue #48）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanupIpRecords } from "./ip-cleanup.mjs";
import { dailyCapReached, getRateStore, ipRateLimited, jstDateKey } from "./ratelimit.mjs";

const NOW = Date.parse("2026-12-24T00:00:00Z");
const MIN = 60_000;
const IP = "203.0.113.5";
const IP_KEY = `ip:${IP}`;
const DAY_KEY = `day:${jstDateKey(NOW)}`;
const STORE_PATH = "/site/site:ikezu-rate";

// HTTP の条件付き書き込みを再現する偽の Blobs。puts に、受け取った書き込みの条件と返したステータスを残す。
// beforeFirstPut は最初の書き込みの直前に呼ぶ（割り込みの再現）。putStatus を渡すと、書き込みには常にそのステータスを返す。
// omitReadEtag は、読み込みの応答に ETag を付けない（netlify dev の Blobs と同じ）。
async function makeBlobsServer(initial = {}, { beforeFirstPut, putStatus, omitReadEtag } = {}) {
  let version = 0;
  const records = new Map();
  const write = (key, value) => records.set(key, { text: JSON.stringify(value), etag: `"v${++version}"` });
  for (const [key, value] of Object.entries(initial)) write(key, value);

  const puts = [];
  const respond = (key, { method, headers, body }) => {
    const current = records.get(key);
    if (method === "delete") {
      records.delete(key);
      return new Response(null, { status: 204 });
    }
    if (method === "get") {
      if (!current) return new Response(null, { status: 404 });
      return new Response(current.text, { headers: omitReadEtag ? {} : { etag: current.etag } });
    }
    if (puts.length === 0) beforeFirstPut?.(write);
    if (putStatus) return new Response(null, { status: putStatus });
    const latest = records.get(key);
    const conflicts =
      (headers["if-match"] && headers["if-match"] !== latest?.etag) || (headers["if-none-match"] === "*" && latest);
    if (conflicts) return new Response(null, { status: 412 });
    write(key, JSON.parse(body));
    return new Response(null, { headers: { etag: records.get(key).etag } });
  };

  const fetch = async (input, options) => {
    const { pathname } = new URL(input);
    if (pathname === STORE_PATH) {
      return Response.json({ blobs: [...records].map(([key, { etag }]) => ({ key, etag })) });
    }
    const res = respond(pathname.slice(STORE_PATH.length + 1), options);
    if (options.method === "put") {
      const { "if-match": ifMatch, "if-none-match": ifNoneMatch } = options.headers;
      puts.push({ ifMatch, ifNoneMatch, status: res.status });
    }
    return res;
  };
  const store = await getRateStore({
    siteID: "site",
    token: "t",
    edgeURL: "https://edge.test",
    uncachedEdgeURL: "https://strong.test",
    fetch,
  });
  return {
    store,
    puts,
    read: (key) => (records.has(key) ? JSON.parse(records.get(key).text) : null),
  };
}

const callDailyCap = (store) => dailyCapReached({ now: NOW, store });

test("新規の記録は if-none-match、既存の記録は読んだときの ETag を if-match で送る", async () => {
  const server = await makeBlobsServer();
  await callDailyCap(server.store);
  await callDailyCap(server.store);
  assert.deepEqual(server.puts, [
    { ifMatch: undefined, ifNoneMatch: "*", status: 200 },
    { ifMatch: '"v1"', ifNoneMatch: undefined, status: 200 },
  ]);
  assert.deepEqual(server.read(DAY_KEY), { c: 2 });
});

test("読んだ後に別の書き込みが入ると 412 になり、読み直した値に加算する", async () => {
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { beforeFirstPut: (write) => write(DAY_KEY, { c: 6 }) });
  assert.equal(await callDailyCap(server.store), false);
  assert.deepEqual(server.puts.map(({ ifMatch, status }) => [ifMatch, status]), [['"v1"', 412], ['"v2"', 200]]);
  assert.deepEqual(server.read(DAY_KEY), { c: 7 });
});

test("同時に 10 件書き込んでも、1日の回数を取りこぼさない", async () => {
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } });
  const results = await Promise.all(Array.from({ length: 10 }, () => callDailyCap(server.store)));
  assert.deepEqual(server.read(DAY_KEY), { c: 15 });
  assert.ok(results.every((limited) => limited === false));
});

test("上限の手前で 10 件が同時に来ても、上限の 250 回までしか通さない", async () => {
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 245 } });
  const results = await Promise.all(Array.from({ length: 10 }, () => callDailyCap(server.store)));
  assert.equal(results.filter((limited) => !limited).length, 5);
});

test("同時に 10 件書き込んでも IP ごとの回数を取りこぼさず、11 件目を止める", async () => {
  const server = await makeBlobsServer();
  const call = () => ipRateLimited(IP, NOW, server.store);
  const results = await Promise.all(Array.from({ length: 10 }, call));
  assert.ok(results.every((limited) => limited === false));
  assert.equal(server.read(IP_KEY).t.length, 10);
  assert.equal(await call(), true);
});

test("競合したら、待ってから再試行する", async (t) => {
  t.mock.method(Math, "random", () => 1); // 待ち時間を上限（1 回目は 50ms）にする
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { beforeFirstPut: (write) => write(DAY_KEY, { c: 6 }) });
  const startedAt = performance.now();
  await callDailyCap(server.store);
  assert.ok(performance.now() - startedAt >= 40);
});

test("競合が続くと 10 回で書き込みをあきらめ、最後に読めた値で判定して通す（オーナー決定）", async (t) => {
  t.mock.method(Math, "random", () => 0); // 待ち時間を 0 にする
  const warn = t.mock.method(console, "warn", () => {});
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { putStatus: 412 });
  assert.equal(await callDailyCap(server.store), false);
  assert.equal(server.puts.length, 10);
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [["[convert] 競合が続き、回数を保存できなかった: day"]]);
});

test("書き込みが拒否されたときも通し、種類だけを警告に出す（オーナー決定）", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const { store } = await makeBlobsServer({}, { putStatus: 403 });
  assert.equal(await callDailyCap(store), false);
  assert.equal(await ipRateLimited(IP, NOW, store), false);
  assert.deepEqual(
    warn.mock.calls.map((c) => c.arguments),
    ["day", "ip"].map((kind) => [`[convert] 回数を保存できていない可能性（応答に ETag が無い）: ${kind}`]),
  );
});

test("読み込みの応答に ETag が無ければ、条件なしで書いて数える", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { omitReadEtag: true });
  assert.equal(await callDailyCap(server.store), false);
  assert.deepEqual(server.puts, [{ ifMatch: undefined, ifNoneMatch: undefined, status: 200 }]);
  assert.deepEqual(server.read(DAY_KEY), { c: 6 });
  assert.match(warn.mock.calls[0].arguments[0], /読み込みの応答に ETag が無く.*: day$/);
});

test("条件なしの書き込みを拒否されたときも通し、警告を出す（オーナー決定）", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { omitReadEtag: true, putStatus: 403 });
  assert.equal(await callDailyCap(server.store), false);
  assert.equal(warn.mock.calls.at(-1).arguments[0], "[convert] 書き込みを拒否され、回数を保存できなかった: day");
});

test("変換のたびに日付と回数だけをログに出し、書き込みが保存されなければ数字が増えない", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  t.mock.method(console, "warn", () => {});
  const healthy = await makeBlobsServer({ [DAY_KEY]: { c: 5 } });
  const rejecting = await makeBlobsServer({ [DAY_KEY]: { c: 5 } }, { putStatus: 403 });
  for (const { store } of [healthy, healthy, rejecting, rejecting]) await callDailyCap(store);
  assert.deepEqual(
    log.mock.calls.map((c) => c.arguments),
    [6, 7, 6, 6].map((count) => [`[convert] 日次カウンタ: 2026-12-24 ${count}`]),
  );
});

test("上限を超えていれば、競合しても再試行せずに止める", async () => {
  const server = await makeBlobsServer({ [DAY_KEY]: { c: 250 } }, { putStatus: 412 });
  assert.equal(await callDailyCap(server.store), true);
  assert.equal(server.puts.length, 1);
});

test("書き込んだ IP の記録を定期実行の掃除が読め、枠を過ぎてから消す", async () => {
  const server = await makeBlobsServer();
  await ipRateLimited(IP, NOW, server.store);
  assert.equal((await cleanupIpRecords(server.store, { now: NOW + 9 * MIN })).kept, 1);
  assert.equal((await cleanupIpRecords(server.store, { now: NOW + 10 * MIN })).deleted, 1);
  assert.equal(server.read(IP_KEY), null);
});
