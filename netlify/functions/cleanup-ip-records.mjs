// netlify/functions/cleanup-ip-records.mjs — 定期実行の関数（Netlify Scheduled Functions）
// 最後の利用から時間がたった IP の記録を消す（issue #44）。消す条件と時間切れの扱いは lib/ip-cleanup.mjs。
// 定期実行の関数は URL から呼び出せない。仮に余分に動いても、枠を過ぎた記録を消すだけで制限には影響しない。

import { getRateStore } from "./lib/ratelimit.mjs";
import { cleanupIpRecords } from "./lib/ip-cleanup.mjs";

const STOP_LABELS = { time: "時間切れで終了", list: "一覧の取得に失敗して終了" };

export default async () => {
  const { deleted, kept, failed, stopped, errorNames } = await cleanupIpRecords(await getRateStore());
  const summary = `[cleanup] IP記録の掃除: 削除 ${deleted} 件・枠内のため保持 ${kept} 件・失敗 ${failed} 件`;
  if (!stopped && failed === 0) {
    console.log(`${summary}・完了`);
  } else {
    console.error(`${summary}・${STOP_LABELS[stopped] ?? "一部失敗"}（残りは次回）`, errorNames.join(","));
  }
};

// 時刻は UTC（18:00 = 日本時間 3:00）。間隔は記録が残る最長の時間を決めるので、変えるときは ADR-0002 も直す。
export const config = { schedule: "0 18 * * *" };
