// ハンドラの結合テスト。ゲートの順序・短絡と requestIkezu のエラー出し分けを検証する。
// Anthropic だけ fetch をモック。call() の既定の context は dev。Turnstile の検証は省かれ、Blobs は使えないが通る。
// 本番の条件で、Blobs の応答まで要るテストは convertInProduction を使う。
// ※ lib/ 配下に置くことで Netlify の関数検出・バンドル対象から外れる。
import { test } from "node:test";
import assert from "node:assert/strict";
import handler, { AI_FAILED_CODE, DAILY_CAP_CODE, TURNSTILE_REJECTED_CODE, UNAVAILABLE_CODE } from "../convert.mjs";
import { PRIVATE_VALUES, convertInProduction } from "../../../tests/convert-in-production.mjs";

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

const deployContext = (value) => ({ deploy: { context: value } });

// context を渡さなければ dev。undefined を渡したときは、そのまま（context なし）でハンドラを呼ぶ。
async function call(req, ...rest) {
  const res = await handler(req, rest.length ? rest[0] : deployContext("dev"));
  return { status: res.status, body: await res.json() };
}

test("handler: POST 以外は 405（最初のゲートで短絡）", async () => {
  const res = await handler(new Request(`${ORIGIN}/api/convert`, { method: "GET", headers: { origin: ORIGIN } }), {});
  assert.equal(res.status, 405);
});

test("handler: 許可外オリジンは 403", async () => {
  const { status, body } = await call(post({ text: "あ" }, "https://evil.example.com"));
  assert.equal(status, 403);
  assert.equal("code" in body, false, "人の確認で断った 403 と区別できない");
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

test("handler: 日次キャップ到達は 503・店じまいの案内・code=daily_cap を返し、Anthropic を呼ばない", async (t) => {
  t.mock.method(console, "log", () => {});
  const warn = t.mock.method(console, "warn", () => {});
  const { response, urls } = await convertInProduction({ usedToday: 250 });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "今日はぎょうさんお越しやして、店じまいどす。また明日おこしやす。",
    code: DAILY_CAP_CODE,
  });
  assert.deepEqual(warn.mock.calls.map((c) => c.arguments), [["[convert] 日次変換上限に到達 — 本日は以降を停止"]]);
  assert.ok(!urls.some((url) => url.includes("api.anthropic.com")), urls.join());
});

// 応答はこの 2 項目だけ。止まった原因が分かる項目を足さない（issue #56）
const UNAVAILABLE_BODY = { error: "ただいま準備中どす。少し待っておくれやす。", code: UNAVAILABLE_CODE };

test("handler: Blobs 障害は 503 で止めるが、案内・識別子・ログを上限到達と分ける（issue #52）", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  const { response, urls } = await convertInProduction({ blobsDown: true });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), UNAVAILABLE_BODY);
  assert.equal(warn.mock.callCount(), 0);
  assert.match(error.mock.calls.at(-1).arguments[0], /日次キャップ用 Blobs 障害/);
  assert.ok(!urls.some((url) => url.includes("api.anthropic.com")), urls.join());
});

test("handler: キー未設定の 503 は Blobs 障害と同じ応答で、Anthropic を呼ばない（issue #56）", async (t) => {
  const error = t.mock.method(console, "error", () => {});
  const { response, urls } = await convertInProduction({ apiKeyMissing: true });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), UNAVAILABLE_BODY);
  assert.match(error.mock.calls.at(-1).arguments[0], /ANTHROPIC_API_KEY 未設定/); // 応答が同じなので、原因はログでしか分からない
  assert.ok(!urls.some((url) => url.includes("api.anthropic.com")), urls.join());
});

// ── 失敗の原因のログ（issue #58）── 応答は理由ごとに同じまま、原因はログでだけ見分ける
const leaky = PRIVATE_VALUES.join(); // 送った値が、外部の応答や例外の文にそのまま入っていた場合
const lostConnection = () => {
  // 本物の fetch の例外は message に送った値を含むことがある（ヘッダーに使えない鍵など）
  throw Object.assign(new TypeError(leaky), { cause: { code: "ENOTFOUND" } });
};
const REJECTED = { status: 403, body: { error: "確認に失敗しましたわ。もういっぺん試しておくれやす。", code: TURNSTILE_REJECTED_CODE } };
const aiFailed = (error) => ({ status: 502, body: { error, code: AI_FAILED_CODE } });
const THINKING = aiFailed("ただいま思案中どす。少し待っておくれやす。");
for (const [name, situation, expected, line] of [
  [
    "Turnstile の通信断",
    { turnstile: lostConnection },
    REJECTED,
    "[convert] Turnstile の通信の失敗 (HTTP 応答なし, TypeError ENOTFOUND)",
  ],
  [
    "Turnstile の応答が JSON でない",
    { turnstile: () => new Response(leaky, { status: 503 }) },
    REJECTED,
    "[convert] Turnstile の通信の失敗 (HTTP 503, SyntaxError)",
  ],
  [
    "Turnstile が不正と答えた",
    { turnstile: () => Response.json({ success: false, "error-codes": ["invalid-input-secret", leaky] }) },
    REJECTED,
    "[convert] Turnstile の確認先が不正と答えた (HTTP 200, error-codes=invalid-input-secret,不明)",
  ],
  [
    "Turnstile の応答に error-codes が無い",
    { turnstile: () => Response.json(null) },
    REJECTED,
    "[convert] Turnstile の確認先が不正と答えた (HTTP 200, error-codes=なし)",
  ],
  [
    "Claude API の通信断",
    { anthropic: lostConnection },
    THINKING,
    "[convert] Anthropic への接続失敗: TypeError ENOTFOUND",
  ],
  [
    "Claude API のエラー",
    { anthropic: () => Response.json({ type: "error", error: { type: "authentication_error", message: leaky } }, { status: 401 }) },
    THINKING,
    "[convert] Anthropic が 401 を返した (error.type=authentication_error)",
  ],
  [
    "Claude API のエラーの種類が想定外",
    { anthropic: () => Response.json({ error: { type: leaky } }, { status: 400 }) },
    THINKING,
    "[convert] Anthropic が 400 を返した (error.type=不明)",
  ],
  [
    "Claude API のエラーが JSON でない",
    { anthropic: () => new Response(leaky, { status: 529 }) },
    THINKING,
    "[convert] Anthropic が 529 を返した (error.type=不明)",
  ],
  [
    "Claude API の 200 が JSON でない",
    { anthropic: () => new Response(leaky) },
    aiFailed("変換に失敗しましたわ。もういっぺん試しておくれやす。"),
    "[convert] Anthropic 応答の JSON パース失敗: SyntaxError",
  ],
  [
    "Claude API の出力が空",
    { anthropic: () => Response.json({ content: [], stop_reason: "end_turn" }) },
    aiFailed("うまい言葉が浮かばへんかったみたい。もういっぺん試しておくれやす。"),
    "[convert] モデル出力が空/不正 (reason=empty-content, stop_reason=end_turn)",
  ],
  [
    "Claude API のエラーの本文が届ききらない",
    { anthropic: () => new Response(new ReadableStream(), { status: 529 }) },
    THINKING,
    "[convert] Anthropic が 529 を返した (error.type=不明)",
  ],
]) {
  test(`handler: ${name} → 原因を 1 行だけログに残し、秘密や入力文は書かない`, async (t) => {
    const logs = [];
    for (const method of ["log", "warn", "error"]) {
      t.mock.method(console, method, (...args) => logs.push(args.map((a) => (a instanceof Error ? a.stack : String(a))).join(" ")));
    }
    const { response, urls } = await convertInProduction(situation);
    assert.deepEqual({ status: response.status, body: await response.json() }, expected);
    assert.deepEqual(logs.filter((l) => !l.startsWith("[convert] 日次カウンタ")), [line]);
    for (const value of PRIVATE_VALUES) assert.ok(!logs.join("\n").includes(value), value);
    if (situation.turnstile) assert.ok(!urls.some((url) => url.includes("api.anthropic.com")), "断ったのに Claude API を呼んでいる");
  });
}

// ── 環境の判定（issue #43）: 鍵なし・Blobs 障害で通すのは dev だけ。process.env.CONTEXT は結果に影響しない ──

const NOT_DEV = [
  ["context なし", undefined],
  ["空の context", {}],
  ...["", "something-new", "production", "deploy-preview", "branch-deploy"].map((v) => [`deploy.context="${v}"`, deployContext(v)]),
];
const CONTEXT_ENV_VALUES = [undefined, "dev", "production"];

// process.env.CONTEXT を各値にして fn を実行し、最後に必ず消す。
async function withEachContextEnv(fn) {
  try {
    for (const value of CONTEXT_ENV_VALUES) {
      if (value === undefined) delete process.env.CONTEXT;
      else process.env.CONTEXT = value;
      await fn(`CONTEXT=${value}`);
    }
  } finally {
    delete process.env.CONTEXT;
  }
}

test("handler: Turnstile の鍵なしは dev 以外なら 403 で、外部を一切呼ばない", async (t) => {
  t.mock.method(console, "error", () => {});
  const fetchMock = t.mock.method(globalThis, "fetch", async () => okResponse({}));
  await withEachContextEnv(async (env) => {
    for (const [name, context] of NOT_DEV) {
      const { status } = await call(post({ text: "本音", turnstileToken: "t" }), context);
      assert.equal(status, 403, `${name} ${env}`);
    }
  });
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("handler: Blobs 障害は dev 以外なら 503 で止め、Anthropic を呼ばない", async (t) => {
  t.mock.method(console, "error", () => {});
  const urls = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    urls.push(String(url));
    return okResponse({ success: true });
  });
  process.env.TURNSTILE_SECRET = "dummy";
  try {
    await withEachContextEnv(async (env) => {
      for (const [name, context] of NOT_DEV) {
        const { status, body } = await call(post({ text: "本音", turnstileToken: "t" }), context);
        assert.equal(status, 503, `${name} ${env}`);
        assert.equal(body.code, UNAVAILABLE_CODE, `${name} ${env}`);
      }
    });
  } finally {
    delete process.env.TURNSTILE_SECRET;
  }
  assert.ok(urls.length > 0);
  assert.ok(urls.every((u) => u.includes("challenges.cloudflare.com")), urls.join());
});

test("handler: dev は鍵なし・Blobs 障害でも変換できる（CONTEXT の値によらない）", async (t) => {
  t.mock.method(console, "error", () => {});
  t.mock.method(console, "warn", () => {});
  mockAnthropic(() => okResponse({ content: [{ type: "text", text: '{"ikezu":"よろしおすなぁ"}' }], stop_reason: "end_turn" }));
  await withEachContextEnv(async (env) => {
    assert.equal((await call(post({ text: "本音" }))).status, 200, env);
  });
});
