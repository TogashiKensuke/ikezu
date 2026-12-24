// 定期実行の関数の結合テスト。本物の Blobs クライアントを使い、通信（fetch）だけを差し替える。
import { test } from "node:test";
import assert from "node:assert/strict";
import handler, { config } from "../cleanup-ip-records.mjs";

const OLD_IP = "203.0.113.7";
const FAILING_IP = "203.0.113.8";

async function runHandler(records) {
  const saved = { fetch: globalThis.fetch, context: globalThis.netlifyBlobsContext, log: console.log, error: console.error };
  const deletedPaths = [];
  const logs = [];
  globalThis.netlifyBlobsContext = Buffer.from(
    JSON.stringify({ siteID: "site", token: "t", edgeURL: "https://edge.test", uncachedEdgeURL: "https://strong.test" }),
  ).toString("base64");
  globalThis.fetch = async (input, { method }) => {
    const url = new URL(input);
    if (url.pathname === "/site/site:ikezu-rate") {
      assert.equal(url.searchParams.get("prefix"), "ip:");
      return Response.json({ blobs: Object.keys(records).map((key) => ({ key, etag: "e" })) });
    }
    if (method === "delete") {
      deletedPaths.push(url.pathname);
      return new Response(null, { status: 204 });
    }
    assert.equal(url.origin, "https://strong.test", "消すかどうかは最新の値で決める");
    const record = records[url.pathname.split("/").pop()];
    // 400 はクライアントが再試行しない失敗。エラー本文に IP が入る場合を再現する。
    return record ? Response.json(record) : new Response(null, { status: 400, headers: { "x-nf-error": url.pathname } });
  };
  console.log = console.error = (...args) => logs.push(args.join(" "));
  try {
    await handler();
  } finally {
    globalThis.fetch = saved.fetch;
    globalThis.netlifyBlobsContext = saved.context;
    console.log = saved.log;
    console.error = saved.error;
  }
  return { deletedPaths, logs };
}

test("掃除の関数: 古い記録の削除を Blobs に送り、件数をログに出す", async () => {
  const { deletedPaths, logs } = await runHandler({ [`ip:${OLD_IP}`]: { t: [0] }, "ip:203.0.113.9": { t: [Date.now()] } });
  assert.deepEqual(deletedPaths, [`/site/site:ikezu-rate/ip:${OLD_IP}`]);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /削除 1 件・枠内のため保持 1 件・失敗 0 件・完了/);
});

test("掃除の関数: 失敗したときもログに IP アドレスを出さない", async () => {
  const { logs } = await runHandler({ [`ip:${OLD_IP}`]: { t: [0] }, [`ip:${FAILING_IP}`]: null });
  assert.match(logs.join(), /失敗 1 件・一部失敗.*BlobsInternalError/);
  assert.doesNotMatch(logs.join(), /203\.0\.113/);
});

test("掃除の関数は定期実行だけで、公開の URL を持たない", () => {
  assert.ok(config.schedule);
  assert.equal(config.path, undefined);
});
