// lib/ratelimit.mjs — レート制限＋コスト天井（状態は Netlify Blobs に保存）。
//   - IPごと: 既定 10分 / 10回。うっかり連打・素人乱用を抑える（公平性）。
//   - 全体日次: 既定 250回/日。IP を変えられても効く「お金の天井」。spend limit より手前で支出を止める。
// メモリ版と違い分散環境でも効く。上限値の根拠（spend limit ¥2,000 ≒ 220〜440変換/日）と
// 設計判断は docs/decisions/0002-known-gaps.md を参照（旧モデルの単価での計算。見直しは issue #37）。

import { setTimeout as sleep } from "node:timers/promises";

// 環境変数を安全に整数化する。空/未設定は既定値。数値でない・負数は警告のうえ既定値（誤設定の黙殺を防ぐ）。
// 0 は有効値として許す（IKEZU_DAILY_CAP=0 で即時全停止＝緊急スイッチに使える）。
function envInt(name, def) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`[convert] 環境変数 ${name}="${raw}" が不正。既定値 ${def} を使用`);
    return def;
  }
  return n;
}

const RATE_WINDOW_MS = envInt("IKEZU_IP_WINDOW_MIN", 10) * 60_000;
const RATE_MAX = envInt("IKEZU_IP_MAX", 10);
const DAILY_MAX = envInt("IKEZU_DAILY_CAP", 250);

// IPごとの記録のキー接頭辞。lib/ip-cleanup.mjs がこの接頭辞の記録だけを消す。
export const IP_KEY_PREFIX = "ip:";

// ── 純粋関数（I/O 無し・テスト対象）─────────────────────────────

// 利用時刻 t が制限の枠内か。枠の長さ以上に未来の時刻は壊れた値とみなし、枠外にする（枠内だといつまでも消せない）。
const isWithinWindow = (t, now, windowMs) => Math.abs(now - t) < windowMs;

// 既存のタイムスタンプ配列と現在時刻から「超過したか」と「保存すべき次の配列」を返す。
// 保存配列は max+1 件で頭打ちにする（攻撃 IP が窓内に大量アクセスしても Blob が肥大しないように）。
export function evaluateIpWindow(timestamps, now, windowMs = RATE_WINDOW_MS, max = RATE_MAX) {
  const recent = (Array.isArray(timestamps) ? timestamps : []).filter((t) => isWithinWindow(t, now, windowMs));
  recent.push(now);
  const trimmed = recent.slice(-(max + 1));
  return { limited: trimmed.length > max, timestamps: trimmed };
}

// 枠内の利用が残っているか。false なら、その記録を消しても evaluateIpWindow の判定は変わらない。
export function hasRecentUse(timestamps, now, windowMs = RATE_WINDOW_MS) {
  return Array.isArray(timestamps) && timestamps.some((t) => isWithinWindow(t, now, windowMs));
}

// 全体日次カウンタの加算と上限判定。
export function evaluateDailyCap(count, max = DAILY_MAX) {
  const next = (Number(count) || 0) + 1;
  return { limited: next > max, count: next };
}

// JST(UTC+9) 基準の日付キー。日本向けサービスなので UTC リセット(9時JST)ではなく JST 0時でリセットする。
export function jstDateKey(now) {
  return new Date(now + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// IPv6 は先頭4グループ（≒ /64）に丸める。完全アドレスをキーにすると、1ユーザーが /64 内に
// 事実上無限のアドレスを持てるため IP ごと制限が無意味化する。IPv4 はそのまま。
export function ipBucket(ip) {
  if (ip && ip.includes(":")) return ip.split(":").slice(0, 4).join(":");
  return ip;
}

// ── I/O（Netlify Blobs）─────────────────────────────────────────

// Netlify Blobs（全インスタンス共有 KV）。getStore は Netlify ランタイム／netlify dev が自動設定する。
// 動的 import なのは、依存ゼロの単体テスト（純粋関数のみ）が @netlify/blobs 解決で落ちないようにするため。
// options はテストで接続先を差し替えるためのもの。
export async function getRateStore(options = {}) {
  const { getStore } = await import("@netlify/blobs");
  return getStore({ ...options, name: "ikezu-rate", consistency: "strong" });
}

// 条件付き書き込みの試行回数の上限（初回を含む）。値を変えるときは ADR-0002 の競合対策も直す。
// 412 で 1 回負けるたびに別の書き込みが 1 件成功しているので、同時書き込みがこの件数までなら全件を数えられる。
const MAX_WRITE_ATTEMPTS = 10;
const RETRY_BASE_MS = 50;
const RETRY_MAX_MS = 1_000;

// losses 回（1 以上）負けた後の待ち時間。競合相手と再び重ならないよう、0〜上限の乱数で散らす。
const retryDelayMs = (losses) => Math.random() * Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** (losses - 1));

// 読んだ記録 current に合わせた書き込みの条件。ETag が無い応答（netlify dev の Blobs など）では条件を付けずに書く。
function writeCondition(current, kind) {
  if (!current) return { onlyIfNew: true };
  if (current.etag) return { onlyIfMatch: current.etag };
  console.warn(`[convert] 読み込みの応答に ETag が無く、同時アクセスの数え漏れを防げない: ${kind}`);
  return {};
}

// 書き込み、競合（412）で負けたら true を返す。Blobs に拒否されたときは止めず、警告だけを出す（オーナー決定・ADR-0002 残トレードオフ①）。
// setJSON は使わない。@netlify/blobs 10.7.8 の setJSON は条件を送信せず、ロックが働かない（issue #48）。
async function writeLosesRace(store, key, value, condition, kind) {
  let result;
  try {
    result = await store.set(key, JSON.stringify(value), condition);
  } catch (e) {
    // 通信の失敗は、読み込みの失敗と同じ扱いにする。条件なしの set は、拒否も例外（BlobsInternalError）で知らせる。
    if (e?.name !== "BlobsInternalError") throw e;
    console.warn(`[convert] 書き込みを拒否され、回数を保存できなかった: ${kind}`); // エラー本文は IP アドレスを含み得るので出さない
    return false;
  }
  if (!result.modified) return true;
  // 条件付きの set は、412 以外の拒否も modified: true で返す。その応答には ETag が無い見込みなので、それで見分ける。
  if (!result.etag) console.warn(`[convert] 回数を保存できていない可能性（応答に ETag が無い）: ${kind}`);
  return false;
}

// Blobs に native atomic increment が無いため、ETag 条件付き書き込みで楽観ロックする。
// 競合したら待ってから読み直し、同時書き込みの数え漏れを防ぐ。
// evaluate(data) は保存する値 value と、上限を超えたか limited を返す。戻り値は最後の evaluate の結果。
// 競合が続いて数えられなかったときも、それだけを理由に止めず、最後に読めた値で判定する（オーナー決定・ADR-0002 残トレードオフ①）。
async function updateBlobJson(store, key, evaluate) {
  const kind = key.split(":")[0]; // キーは IP アドレスを含み得るので、ログには種類（ip / day）だけを出す
  let next;
  for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(retryDelayMs(attempt));
    const current = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    next = evaluate(current ? current.data : null);
    const lostRace = await writeLosesRace(store, key, next.value, writeCondition(current, kind), kind);
    // 上限を超えた判定は読み直しても変わらないので、書けていなくても再試行しない。
    if (!lostRace || next.limited) return next;
  }
  console.warn(`[convert] 競合が続き、回数を保存できなかった: ${kind}`);
  return next;
}

// IPごとのレート制限。公平性・素人連打よけが目的なので、Blobs 障害時は fail-open（正規ユーザーを巻き込まない）。
// store は注入可能（テスト用）。未指定なら Netlify Blobs を使う。
export async function ipRateLimited(ip, now = Date.now(), store) {
  if (!ip) return false; // IP 不明なら誤遮断を避けて通す
  try {
    store = store || (await getRateStore());
    const { limited } = await updateBlobJson(store, `${IP_KEY_PREFIX}${ipBucket(ip)}`, (data) => {
      const { limited, timestamps } = evaluateIpWindow(data ? data.t : null, now);
      return { value: { t: timestamps }, limited };
    });
    return limited;
  } catch (e) {
    // エラーの本文には URL（= IP アドレス）が入り得るので、種類の名前だけを出す。
    console.error("[convert] IP レート用 Blobs 障害（fail-open）:", e?.name);
    return false;
  }
}

// 全体の日次変換数キャップ（お金の天井）。課金が発生し得る Anthropic 呼び出しの直前に一度だけ呼ぶ
// （予約方式: 課金されない 4xx/5xx も数えるため天井としては安全側に振れる）。
// 戻り値は "ok"（通してよい）/ "limited"（上限。超過を読めていれば、保存に失敗してもこちら）/ "unavailable"（障害。回数を読めないか、保存の通信に失敗した）。変換してよいのは "ok" だけ。
// 支出保護を最優先する方針なので、Blobs 障害時は fail-CLOSED（天井不明なら止める）。localDev のときだけ通す。
// ⚠️ 書き込みを拒否されただけでは止めない（オーナー決定・ADR-0002 残トレードオフ①）。
export async function checkDailyCap({ localDev = false, now = Date.now(), store } = {}) {
  let overCap = false;
  try {
    store = store || (await getRateStore());
    const date = jstDateKey(now);
    const { value, limited } = await updateBlobJson(store, `day:${date}`, (data) => {
      const { limited, count } = evaluateDailyCap(data ? data.c : 0);
      overCap = limited;
      return { value: { c: count }, limited };
    });
    // 続けて変換しても数字が増えなければ、書き込みが保存されていない（確かめ方は docs/daily-cap-monitoring.md）。
    console.log(`[convert] 日次カウンタ: ${date} ${value.c}`);
    return limited ? "limited" : "ok";
  } catch (e) {
    if (localDev) {
      console.warn("[convert] 日次キャップ用 Blobs 利用不可 — dev のため通す:", e && e.message);
      return "ok";
    }
    if (overCap) {
      // 上限を超えた回数は読めているので、保存に失敗しても判定は変わらない。
      console.warn("[convert] 上限到達後の回数を保存できなかった:", e?.name);
      return "limited";
    }
    console.error("[convert] 日次キャップ用 Blobs 障害（fail-closed・支出保護優先）:", e);
    return "unavailable";
  }
}
