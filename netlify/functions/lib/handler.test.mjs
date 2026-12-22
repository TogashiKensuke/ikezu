// ハンドラの結合テスト。ゲートの順序・短絡と requestIkezu のエラー出し分けを検証する。
// Anthropic だけ fetch をモック。Blobs/Turnstile は dev のため自動スキップ（fetch を呼ばない）。
// ※ lib/ 配下に置くことで Netlify の関数検出・バンドル対象から外れる。
import { test } from "node:test";
import assert from "node:assert/strict";
import handler, { DAILY_CAP_CODE } from "../convert.mjs";

process.env.ANTHROPIC_API_KEY = "sk-test-dummy"; // 503（キー未設定）を避ける。実際の呼び出しはモック

const ORIGIN = "https://ikezu.gatowostudio.com";
const post = (body, origin = ORIGIN) =>
  new Request(`${ORIGIN}/api/convert`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", "x-nf-client-connection-ip": "203.0.113.5" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function mockAnthropic(impl) {
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("api.anthropic.com")) return impl(url, opts);
    throw new Error("想定外の外部呼び出し: " + url);
  };
}
const okResponse = (obj) =>
  new Response(JSON.stringify(obj), { status: 200, headers: { "content-type": "application/json" } });

async function call(req) {
  const res = await handler(req, {});
  return { status: res.status, body: await res.json() };
}

test("handler: POST 以外は 405（最初のゲートで短絡）", async () => {
  const res = await handler(new Request(`${ORIGIN}/api/convert`, { method: "GET", headers: { origin: ORIGIN } }), {});
  assert.equal(res.status, 405);
});

test("handler: 許可外オリジンは 403", async () => {
  assert.equal((await call(post({ text: "あ" }, "https://evil.example.com"))).status, 403);
});

test("handler: 空入力は 400、JSON null も 400（body 正規化）", async () => {
  assert.equal((await call(post({ text: "  " }))).status, 400);
  assert.equal((await call(post("null"))).status, 400);
});

test("handler: 正常時は 200 で ikezu を返す", async () => {
  mockAnthropic(() => okResponse({ content: [{ type: "text", text: '{"ikezu":"よろしおすなぁ"}' }], stop_reason: "end_turn" }));
  const { status, body } = await call(post({ text: "また長居して困る" }));
  assert.equal(status, 200);
  assert.equal(body.ikezu, "よろしおすなぁ");
});

test("handler: Anthropic が HTTP エラー → 502「思案中」", async () => {
  mockAnthropic(() => new Response("err", { status: 529 }));
  const { status, body } = await call(post({ text: "本音" }));
  assert.equal(status, 502);
  assert.match(body.error, /思案中/);
});

test("handler: Anthropic が非JSON → 502「変換に失敗」", async () => {
  mockAnthropic(() => new Response("<html>not json</html>", { status: 200 }));
  const { status, body } = await call(post({ text: "本音" }));
  assert.equal(status, 502);
  assert.match(body.error, /変換に失敗/);
});

test("handler: モデル出力が空 → 502「言葉が浮かばへん」", async () => {
  mockAnthropic(() => okResponse({ content: [], stop_reason: "end_turn" }));
  const { status, body } = await call(post({ text: "本音" }));
  assert.equal(status, 502);
  assert.match(body.error, /浮かばへん/);
});

test("handler: 日次キャップ到達の 503 は code=daily_cap を持ち、Anthropic を呼ばない", async () => {
  // 本番で Blobs が使えない → 日次キャップは fail-closed（到達扱い）になる。Turnstile は成功をモック。
  process.env.CONTEXT = "production";
  process.env.TURNSTILE_SECRET = "dummy";
  let anthropicCalled = false;
  globalThis.fetch = async (url) => {
    if (String(url).includes("challenges.cloudflare.com")) return okResponse({ success: true });
    anthropicCalled = true;
    throw new Error("呼ばれてはいけない: " + url);
  };
  try {
    const { status, body } = await call(post({ text: "また長居して困る", turnstileToken: "t" }));
    assert.equal(status, 503);
    assert.equal(body.code, DAILY_CAP_CODE);
    assert.equal(anthropicCalled, false);
  } finally {
    delete process.env.CONTEXT;
    delete process.env.TURNSTILE_SECRET;
  }
});

test("handler: キー未設定の 503 は daily_cap ではない（案内に誤爆しない）", async () => {
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  try {
    const { status, body } = await call(post({ text: "また長居して困る" }));
    assert.equal(status, 503);
    assert.equal(body.code, undefined);
  } finally {
    process.env.ANTHROPIC_API_KEY = saved;
  }
});
