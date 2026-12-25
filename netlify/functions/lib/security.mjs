// lib/security.mjs — エッジのセキュリティ判定（オリジン許可・クライアント IP・Turnstile）。
// ※ これらは「素の curl・他サイト埋め込み」を弾く速度制限。bot を本気で止めるのは Turnstile、
//    最終的なコスト上限は Anthropic の spend limit と全体日次キャップ（lib/ratelimit.mjs）。

import { errorLabel, safeErrorCode } from "./log.mjs";

// 許可オリジン（本番＋ローカル開発）。Origin/Referer がこれ以外なら拒否する。
const ALLOWED_ORIGINS = [
  "https://ikezu.gatowostudio.com",
  "http://localhost:8888", // netlify dev 既定
  "http://localhost:8080",
  "http://localhost:3000",
];

// ── 純粋関数（I/O 無し・テスト対象）─────────────────────────────

// Origin（無ければ Referer のオリジン）が許可リストにあるか。どちらも無ければ拒否。
export function isAllowedOrigin(req, allowed = ALLOWED_ORIGINS) {
  const origin = req.headers.get("origin");
  if (origin) return allowed.includes(origin);
  const referer = req.headers.get("referer");
  if (!referer) return false;
  try {
    return allowed.includes(new URL(referer).origin);
  } catch {
    return false;
  }
}

// 自分の PC での開発（netlify dev）か。鍵なし・Blobs 障害のときに変換を通してよいのはここだけ。
// 本番・プレビュー・環境が不明なときは false（止める側）。
// 環境変数 CONTEXT は Netlify のビルド用で、関数の実行時にある保証が無いので使わない（issue #43）。
export function isLocalDev(context) {
  return context?.deploy?.context === "dev";
}

// ── リクエスト由来の抽出・外部 I/O ─────────────────────────────

// Netlify が付与する信頼ヘッダのみ使う。
// x-forwarded-for はクライアントが詐称可能なので、レート制限のキーには使わない。
export function clientIp(req, context) {
  return req.headers.get("x-nf-client-connection-ip") || (context && context.ip) || "";
}

// Cloudflare Turnstile 検証。断った理由は、応答には出さずログで見分ける（見方は docs/daily-cap-monitoring.md）。
// TURNSTILE_SECRET 未設定なら fail-closed（無防備に配信しない）。localDev のときだけ検証を省いて通す。
export async function verifyTurnstile(token, ip, { localDev = false } = {}) {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) {
    if (localDev) return true;
    console.error("[convert] TURNSTILE_SECRET 未設定 — リクエストを拒否");
    return false;
  }
  if (!token) {
    console.warn("[convert] Turnstile のトークンが無い");
    return false;
  }
  let res, data;
  try {
    res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
    });
    data = await res.json();
  } catch (e) {
    console.error(`[convert] Turnstile の通信の失敗 (HTTP ${res?.status ?? "応答なし"}, ${errorLabel(e)})`);
    return false;
  }
  if (data?.success === true) return true;
  const codes = Array.isArray(data?.["error-codes"]) ? data["error-codes"].map(safeErrorCode) : [];
  console.warn(`[convert] Turnstile の確認先が不正と答えた (HTTP ${res.status}, error-codes=${codes.join(",") || "なし"})`);
  return false;
}
