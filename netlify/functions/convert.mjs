// netlify/functions/convert.mjs — Netlify Functions (v2 / ESM)
// POST /api/convert   body: { "text": "本音(標準語)", "turnstileToken"?: "..." }  ->  { "ikezu": "..." }
//
// このファイルは「HTTP エンドポイント」の薄いオーケストレーション層。
// 個別ロジックは netlify/functions/lib/* に分離（anthropic / ratelimit / security / validation）。
// API キーは環境変数 ANTHROPIC_API_KEY からのみ読む。クライアントには絶対に出さない。

import { validateInput } from "./lib/validation.mjs";
import { isAllowedOrigin, clientIp, isLocalDev, verifyTurnstile } from "./lib/security.mjs";
import { ipRateLimited, checkDailyCap } from "./lib/ratelimit.mjs";
import { requestIkezu } from "./lib/anthropic.mjs";

// 日次キャップ到達を他の 503（PREPARING_MESSAGE）と見分けるための識別子。フロント web/public/convert-error.mjs と同期。
export const DAILY_CAP_CODE = "daily_cap";

const PREPARING_MESSAGE = "ただいま準備中どす。少し待っておくれやす。";

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// 【一時的】本番で context.deploy.context の値を確かめるログ（issue #43）。消す条件と、一緒に消すものは docs/RESULT.md の issue #43。
// 値は決まった語に丸め、CONTEXT は有無だけを出す。
function logDeployContext(context) {
  const value = context?.deploy?.context;
  const label = ["production", "deploy-preview", "branch-deploy", "dev"].includes(value) ? value : "unknown";
  console.log(`[convert] deploy context: ${label} / CONTEXT env set: ${Boolean(process.env.CONTEXT)}`);
}

export default async (req, context) => {
  // 同一オリジン専用。クロスオリジン利用は想定せず、プリフライト(OPTIONS)も扱わない。
  if (req.method !== "POST") {
    logDeployContext(context); // 変換せずに、ページを開くだけ（GET）で出せる場所に置く
    return json({ error: "POST しておくれやす。" }, 405);
  }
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
    return json({ error: "確認に失敗しましたわ。もういっぺん試しておくれやす。" }, 403);
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.error("[convert] ANTHROPIC_API_KEY 未設定");
    return json({ error: PREPARING_MESSAGE }, 503);
  }

  // 全体の日次キャップ（課金が発生し得る Anthropic 呼び出しの直前で予約加算。お金の天井）。
  const dailyCap = await checkDailyCap({ localDev });
  if (dailyCap === "limited") {
    console.warn("[convert] 日次変換上限に到達 — 本日は以降を停止");
    return json({ error: "今日はぎょうさんお越しやして、店じまいどす。また明日おこしやす。", code: DAILY_CAP_CODE }, 503);
  }
  if (dailyCap !== "ok") return json({ error: PREPARING_MESSAGE }, 503); // 障害。原因のログは checkDailyCap が出す

  const result = await requestIkezu(v.text, apiKey);
  if (!result.ok) {
    // requestIkezu の kind ごとに京都弁トーンのメッセージを返す（世界観維持）。
    const messages = {
      upstream: "ただいま思案中どす。少し待っておくれやす。",
      badjson: "変換に失敗しましたわ。もういっぺん試しておくれやす。",
      empty: "うまい言葉が浮かばへんかったみたい。もういっぺん試しておくれやす。",
    };
    return json({ error: messages[result.kind] || messages.upstream }, 502);
  }

  return json({ ikezu: result.ikezu }, 200);
};

export const config = { path: "/api/convert" };
