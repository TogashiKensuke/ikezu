// netlify/functions/convert.mjs — Netlify Functions (v2 / ESM)
// POST /api/convert   body: { "text": "本音(標準語)", "turnstileToken"?: "..." }  ->  { "ikezu": "..." }
//
// このファイルは「HTTP エンドポイント」の薄いオーケストレーション層。
// 個別ロジックは netlify/functions/lib/* に分離（anthropic / log / ratelimit / security / validation）。
// API キーは環境変数 ANTHROPIC_API_KEY からのみ読む。クライアントには絶対に出さない。

import { validateInput } from "./lib/validation.mjs";
import { isAllowedOrigin, clientIp, isLocalDev, verifyTurnstile } from "./lib/security.mjs";
import { ipRateLimited, checkDailyCap } from "./lib/ratelimit.mjs";
import { requestIkezu } from "./lib/anthropic.mjs";

// 変換できなかった理由を画面が見分けるための識別子。フロント web/public/convert-error.mjs と同期。
export const DAILY_CAP_CODE = "daily_cap"; // 日次キャップ到達
export const UNAVAILABLE_CODE = "unavailable"; // Blobs 障害か API キー未設定。どちらかは応答に出さず、関数のログで見分ける
export const TURNSTILE_REJECTED_CODE = "turnstile_rejected"; // 人の確認で断った 403。許可外オリジンの 403 には付けない
export const AI_FAILED_CODE = "ai_failed"; // Claude API の失敗の 502。Netlify 自身が返す 502 には付かない

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

const unavailableResponse = () => json({ error: "ただいま準備中どす。少し待っておくれやす。", code: UNAVAILABLE_CODE }, 503);

export default async (req, context) => {
  // 同一オリジン専用。クロスオリジン利用は想定せず、プリフライト(OPTIONS)も扱わない。
  if (req.method !== "POST") return json({ error: "POST しておくれやす。" }, 405);
  if (!isAllowedOrigin(req)) return json({ error: "どちらさんどす？" }, 403);

  let body;
  try {
    body = await req.json();
  } catch {
    body = {};
  }
  if (!body || typeof body !== "object") body = {}; // JSON が null/配列/数値でも安全に扱う

  const v = validateInput(body.text);
  if (!v.ok) return json({ error: v.error }, 400);

  // ここから先は Blobs／外部 I/O。安価なローカル検証（メソッド・オリジン・入力）を通った要求だけ進める。
  const ip = clientIp(req, context);
  const localDev = isLocalDev(context);
  if (await ipRateLimited(ip)) return json({ error: "ちょっと急ぎすぎどす。少し待っておくれやす。" }, 429);

  if (!(await verifyTurnstile(body.turnstileToken, ip, { localDev }))) {
    return json({ error: "確認に失敗しましたわ。もういっぺん試しておくれやす。", code: TURNSTILE_REJECTED_CODE }, 403);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("[convert] ANTHROPIC_API_KEY 未設定");
    return unavailableResponse();
  }

  // 全体の日次キャップ（課金が発生し得る Anthropic 呼び出しの直前で予約加算。お金の天井）。
  const dailyCap = await checkDailyCap({ localDev });
  if (dailyCap === "limited") {
    console.warn("[convert] 日次変換上限に到達 — 本日は以降を停止");
    return json({ error: "今日はぎょうさんお越しやして、店じまいどす。また明日おこしやす。", code: DAILY_CAP_CODE }, 503);
  }
  if (dailyCap !== "ok") return unavailableResponse(); // 障害。原因のログは checkDailyCap が出す

  const result = await requestIkezu(v.text, apiKey);
  if (!result.ok) {
    // requestIkezu の kind ごとに京都弁トーンのメッセージを返す（世界観維持）。
    const messages = {
      upstream: "ただいま思案中どす。少し待っておくれやす。",
      badjson: "変換に失敗しましたわ。もういっぺん試しておくれやす。",
      empty: "うまい言葉が浮かばへんかったみたい。もういっぺん試しておくれやす。",
    };
    return json({ error: messages[result.kind] || messages.upstream, code: AI_FAILED_CODE }, 502);
  }

  return json({ ikezu: result.ikezu }, 200);
};

export const config = { path: "/api/convert" };
