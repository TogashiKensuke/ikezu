// lib/ratelimit.mjs — レート制限＋コスト天井（状態は Netlify Blobs に保存）。
//   - IPごと: 既定 10分 / 10回。うっかり連打・素人乱用を抑える（公平性）。
//   - 全体日次: 既定 250回/日。IP を変えられても効く「お金の天井」。spend limit より手前で支出を止める。
// メモリ版と違い分散環境でも効く。上限値の根拠（spend limit ¥2,000 ≒ 220〜440変換/日）と
// 設計判断は docs/decisions/0002-known-gaps.md を参照（旧モデルの単価での計算。見直しは issue #37）。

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
export async function getRateStore() {
  const { getStore } = await import("@netlify/blobs");
  return getStore({ name: "ikezu-rate", consistency: "strong" });
}

// Blobs に native atomic increment が無いため、ETag 条件付き書き込み（onlyIfMatch/onlyIfNew）で
// 楽観ロックする。競合時は読み直してリトライし、RMW の lost-update／天井の取りこぼしを防ぐ。
// ⚠️ @netlify/blobs 10.7.8 の setJSON は条件を送信しないため、このロックは現状働いていない（ADR-0002 の競合対策の注記）。
//    書き込みの失敗も成功扱いになるので、日次キャップの fail-closed が働くのは読み取りに失敗したときだけ。
// 戻り値は mutate(data)→{value, decision} の decision。
// ※ リトライ上限到達時は「最後に読めた値での判定」を返す＝加算が永続化されないことがあり、
//    日次キャップをわずかに取りこぼし得る（実害は spend limit が backstop。ADR-0002 残トレードオフ①）。
async function updateBlobJson(store, key, mutate, maxRetries = 5) {
  let last;
  for (let i = 0; i < maxRetries; i++) {
    const cur = await store.getWithMetadata(key, { type: "json", consistency: "strong" });
    const { value, decision } = mutate(cur ? cur.data : null);
    last = decision;
    const opts = cur && cur.etag ? { onlyIfMatch: cur.etag } : { onlyIfNew: true };
    const res = await store.setJSON(key, value, opts);
    if (!res || res.modified !== false) return decision; // 競合なしで書けた
  }
  // キーは IP アドレスを含み得るので、種類（ip / day）だけを出す。
  console.warn(`[convert] Blobs 楽観ロック競合がリトライ上限に到達: ${key.split(":")[0]}`);
  return last;
}

// IPごとのレート制限。公平性・素人連打よけが目的なので、Blobs 障害時は fail-open（正規ユーザーを巻き込まない）。
// store は注入可能（テスト用）。未指定なら Netlify Blobs を使う。
export async function ipRateLimited(ip, now = Date.now(), store) {
  if (!ip) return false; // IP 不明なら誤遮断を避けて通す
  try {
    store = store || (await getRateStore());
    return await updateBlobJson(store, `${IP_KEY_PREFIX}${ipBucket(ip)}`, (data) => {
      const { limited, timestamps } = evaluateIpWindow(data ? data.t : null, now);
      return { value: { t: timestamps }, decision: limited };
    });
  } catch (e) {
    // エラーの本文には URL（= IP アドレス）が入り得るので、種類の名前だけを出す。
    console.error("[convert] IP レート用 Blobs 障害（fail-open）:", e?.name);
    return false;
  }
}

// 全体の日次変換数キャップ（お金の天井）。課金が発生し得る Anthropic 呼び出しの直前に一度だけ呼ぶ
// （予約方式: 課金されない 4xx/5xx も数えるため天井としては安全側に振れる）。
// 支出保護を最優先する方針なので、Blobs 障害時は本番のみ fail-CLOSED（天井不明なら止める）。
// dev/preview は検証できるよう通す（Turnstile と同じ dev スキップ方針）。
export async function dailyCapReached(now = Date.now(), store) {
  try {
    store = store || (await getRateStore());
    return await updateBlobJson(store, `day:${jstDateKey(now)}`, (data) => {
      const { limited, count } = evaluateDailyCap(data ? data.c : 0);
      return { value: { c: count }, decision: limited };
    });
  } catch (e) {
    if (process.env.CONTEXT === "production") {
      console.error("[convert] 日次キャップ用 Blobs 障害（本番 fail-closed・支出保護優先）:", e);
      return true;
    }
    console.warn("[convert] 日次キャップ用 Blobs 利用不可 — dev のため通す:", e && e.message);
    return false;
  }
}
