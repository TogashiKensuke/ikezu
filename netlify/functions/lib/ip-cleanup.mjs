// lib/ip-cleanup.mjs — レート制限の枠を過ぎた IP の記録（ip:）を消す（issue #44・ADR-0002）。
// Netlify Blobs には期限切れで自動的に消える機能が無いため、定期実行の関数から呼ぶ。
// 日次カウンタ（day:）には触れない。ログと戻り値には件数だけを出し、キー（= IP アドレス）は出さない。

import { IP_KEY_PREFIX, hasRecentUse } from "./ratelimit.mjs";

const CONCURRENCY = 20;
// 定期実行の関数は 30 秒で打ち切られる。新しい処理は 20 秒で始めるのをやめ、実行中の処理（最長 8 秒）を待って終える。
const TIME_BUDGET_MS = 20_000;
// Blobs クライアントは失敗時に 5 秒ずつ待って最大 5 回再試行する。1 件の失敗で全体が止まらないよう、待たずに次へ進む。
const RECORD_TIMEOUT_MS = 4_000;
// 一覧が取れないとその回は何も消せないので、再試行を 1 回は待つ。
const LIST_TIMEOUT_MS = 8_000;

// run(signal) を制限時間つきで待つ。時間切れなら signal を中断済みにして TimeoutError を投げる。
async function withTimeout(ms, run) {
  const controller = new AbortController();
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort(new DOMException("時間切れ", "TimeoutError"));
      reject(controller.signal.reason);
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

// 壊れた JSON は null（＝利用時刻なし）として扱う。通信の失敗はここに含めず、呼び出し元で失敗に数える。
function parseTimestamps(text) {
  try {
    return JSON.parse(text)?.t;
  } catch {
    return null;
  }
}

// 1 件を処理し、結果の種類（"deleted" / "kept"）を返す。
// 読んでから消すまでの間（失敗した削除をクライアントが再送している間も含む）に同じ IP が利用すると、その分の回数も消える。Blobs に条件付きの削除が無いため
// 防げないが、対象は枠を過ぎた IP だけなので、数え直しになるだけで制限は次の利用から働く。
async function cleanOne(store, key, now, signal) {
  const text = await store.get(key, { type: "text", consistency: "strong" });
  if (text === null) return "deleted"; // 一覧を取った後に、もう消えている
  if (hasRecentUse(parseTimestamps(text), now)) return "kept";
  signal.throwIfAborted(); // 時間切れの後に応答が届いても、古い判断で消さない
  await store.delete(key);
  return "deleted";
}

// items を最大 CONCURRENCY 件まで同時に処理する。shouldStop() が true になったら新しい処理を始めない。
async function forEachConcurrent(items, shouldStop, run) {
  const queue = items.values(); // 全ワーカーで 1 つのイテレータを共有し、1 件ずつ取り出す
  const worker = async () => {
    for (const item of queue) {
      if (shouldStop()) return;
      await run(item);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
}

// 戻り値の stopped は、最後まで見られなかった理由: null（全件見た）/ "time"（時間切れ）/ "list"（一覧の取得に失敗）。
export async function cleanupIpRecords(
  store,
  {
    now = Date.now(),
    timeBudgetMs = TIME_BUDGET_MS,
    recordTimeoutMs = RECORD_TIMEOUT_MS,
    listTimeoutMs = LIST_TIMEOUT_MS,
  } = {},
) {
  const counts = { deleted: 0, kept: 0, failed: 0 };
  // エラーの本文には URL（= IP アドレス）が入り得るので、種類の名前だけを残す。
  const errorNames = new Set();
  const finish = (stopped) => ({ ...counts, stopped, errorNames: [...errorNames] });

  const startedAt = performance.now();
  const isOverBudget = () => performance.now() - startedAt >= timeBudgetMs;
  const cleanKey = async (key) => {
    try {
      counts[await withTimeout(recordTimeoutMs, (signal) => cleanOne(store, key, now, signal))]++;
    } catch (e) {
      counts.failed++;
      errorNames.add(e?.name || "Error");
    }
  };

  const pages = store.list({ prefix: IP_KEY_PREFIX, paginate: true })[Symbol.asyncIterator]();
  while (!isOverBudget()) {
    let page;
    try {
      page = await withTimeout(listTimeoutMs, () => pages.next());
    } catch (e) {
      errorNames.add(e?.name || "Error");
      return finish("list");
    }
    if (page.done) return finish(null);
    await forEachConcurrent(page.value.blobs, isOverBudget, ({ key }) => cleanKey(key));
  }
  return finish("time");
}
