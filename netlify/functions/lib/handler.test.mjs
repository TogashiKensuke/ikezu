// ハンドラの結合テスト。ゲートの順序・短絡と requestIkezu のエラー出し分けを検証する。
// Anthropic だけ fetch をモック。call() の既定の context は dev。Turnstile の検証は省かれ、Blobs は使えないが通る。
// 本番の条件で、Blobs の応答まで要るテストは convertInProduction を使う。
// ※ lib/ 配下に置くことで Netlify の関数検出・バンドル対象から外れる。
import { test } from "node:test";
import assert from "node:assert/strict";
import handler, { DAILY_CAP_CODE } from "../convert.mjs";
import { convertInProduction } from "../../../tests/convert-in-production.mjs";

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

test("handler: Blobs 障害は 503 で止めるが、案内・識別子・ログを上限到達と分ける（issue #52）", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const error = t.mock.method(console, "error", () => {});
  const { response, urls } = await convertInProduction({ blobsDown: true });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "ただいま準備中どす。少し待っておくれやす。" });
  assert.equal(warn.mock.callCount(), 0);
  assert.match(error.mock.calls.at(-1).arguments[0], /日次キャップ用 Blobs 障害/);
  assert.ok(!urls.some((url) => url.includes("api.anthropic.com")), urls.join());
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
        assert.equal(body.code, undefined, `${name} ${env}`);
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

// 【一時的】logDeployContext と一緒に消す（issue #43）。
test("handler: 確認用ログは GET で 1 行だけ出し、決まった語と CONTEXT の有無しか含まない", async (t) => {
  const log = t.mock.method(console, "log", () => {});
  const get = () => new Request(`${ORIGIN}/api/convert`, { headers: { "x-nf-client-connection-ip": "203.0.113.5" } });
  await handler(get(), deployContext("production"));
  await handler(get(), deployContext("203.0.113.5"));
  process.env.CONTEXT = "secret-value";
  try {
    await handler(get(), undefined);
    await call(post({ text: "" }), deployContext("production")); // POST では出さない
  } finally {
    delete process.env.CONTEXT;
  }
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [
    ["[convert] deploy context: production / CONTEXT env set: false"],
    ["[convert] deploy context: unknown / CONTEXT env set: false"],
    ["[convert] deploy context: unknown / CONTEXT env set: true"],
  ]);
});
