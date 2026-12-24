// 変換に失敗したときの案内（issue #40）。ブラウザの英語の例外文を画面に出さない。
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DAILY_CAP_CODE, UNAVAILABLE_CODE, convertErrorMessage } from "../web/public/convert-error.mjs";
import { PRESETS } from "../web/public/presets.mjs";
import { convertInProduction } from "./convert-in-production.mjs";

// オーナー承認済みの文言（2026-12-24）。変えるときはオーナーの確認が要る
const NETWORK_MESSAGE = "つながりが悪いようどす。電波を確かめて、もういっぺん試しておくれやす。";
const SERVER_MESSAGE = "変換に失敗しましたわ。もういっぺん試しておくれやす。";

test("応答を受け取れなければ通信の案内、受け取れたらサーバーの文か不調の案内を選ぶ", () => {
  assert.equal(convertErrorMessage({ received: false, data: null }), NETWORK_MESSAGE);
  assert.equal(convertErrorMessage({ received: true, data: { error: "準備中どす。" } }), "準備中どす。");
  for (const data of [null, {}, [], "x", { error: "" }, { error: { message: "Bad Gateway" } }]) {
    assert.equal(convertErrorMessage({ received: true, data }), SERVER_MESSAGE, JSON.stringify(data));
  }
});

// ── 画面の挙動 ── 本物の app.js を、DOM・Turnstile・fetch の代役の上で動かす。
// 「エラーの後にもう一度変換できる」はボタンの復帰とトークンの取り直しまで通さないと確かめられないため、ソースの照合では済ませない。
// 例文ボタンの画面テストも、この代役を使うためここに置く
const publicDir = new URL("../web/public/", import.meta.url);
const saved = {};
function stub(name, value) {
  saved[name] ??= Object.getOwnPropertyDescriptor(globalThis, name) ?? null;
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
let elements, replies, sentTokens, loads = 0;

function fakeElement() {
  const classes = new Set();
  return {
    value: "",
    textContent: "",
    maxLength: 50,
    hidden: true,
    disabled: false,
    classList: {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)),
      contains: (name) => classes.has(name),
    },
    addEventListener() {},
    appendChild() {},
  };
}
const $ = (id) => {
  if (!elements.has(id)) elements.set(id, fakeElement());
  return elements.get(id);
};

// app.js はサイトのルートからの絶対パスで import するので、Node で読める URL に直してから読み込む。
// 末尾の番号は、テストごとに新しい画面として読み込み直すため（同じ URL は使い回される）
async function openScreen() {
  const source = await readFile(new URL("app.js", publicDir), "utf8");
  const runnable = source.replace(/from "\//g, `from "${publicDir.href}`) + `\n// ${++loads}`;
  await import("data:text/javascript;charset=utf-8," + encodeURIComponent(runnable));
}

beforeEach(async () => {
  mock.method(console, "error", () => {});
  elements = new Map();
  replies = [];
  sentTokens = [];
  let token = 1;
  stub("window", {
    turnstile: { getResponse: () => `token-${token}`, reset: () => { token++; } },
  });
  stub("document", {
    getElementById: $,
    createElement: fakeElement,
    querySelectorAll: () => [],
    head: { appendChild() {} },
  });
  stub("fetch", async (url, init) => {
    assert.equal(url, "/api/convert");
    sentTokens.push(JSON.parse(init.body).turnstileToken);
    return replies.shift()();
  });
  await openScreen();
});
afterEach(() => {
  mock.restoreAll();
  for (const [name, desc] of Object.entries(saved)) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete globalThis[name];
    delete saved[name];
  }
});

const json = (body, status) => () => new Response(JSON.stringify(body), { status });
const offline = () => { throw new TypeError("Failed to fetch"); };
const cutMidway = () => new Response(new ReadableStream({
  start: (controller) => controller.error(new TypeError("network error")),
}));

async function convertWith(reply) {
  replies.push(reply);
  $("input").value = "そろそろ帰ってほしい";
  await $("btn").onclick();
}

for (const [name, reply, message] of [
  ["通信断", offline, NETWORK_MESSAGE],
  ["応答の途中で回線切れ", cutMidway, NETWORK_MESSAGE],
  ["JSON でない 502", () => new Response("Internal Error", { status: 502 }), SERVER_MESSAGE],
  ["JSON でない 200", () => new Response("<html></html>", { status: 200 }), SERVER_MESSAGE],
  ["本文が null の 502", json(null, 502), SERVER_MESSAGE],
  ["error の無い 502", json({}, 502), SERVER_MESSAGE],
  ["JSON の 502", json({ error: "ただいま思案中どす。少し待っておくれやす。" }, 502), "ただいま思案中どす。少し待っておくれやす。"],
]) {
  test(`${name}: 日本語の案内を出し、もう一度変換できる`, async () => {
    await convertWith(reply);
    assert.equal($("err").textContent, message);
    assert.equal($("result").classList.contains("show"), false);
    assert.equal($("btn").disabled, false);
    const logged = console.error.mock.calls.filter((call) => call.arguments[0] === "[convert]"); // Node 自身の警告は数えない
    assert.equal(logged.length, 1, "失敗の原因がコンソールに残っていない");

    await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
    assert.equal($("err").textContent, "");
    assert.equal($("ikezu").textContent, "ええ時計してはりますなぁ。");
    assert.equal($("result").classList.contains("show"), true);
    assert.deepEqual(sentTokens, ["token-1", "token-2"], "使い捨ての Turnstile トークンを使い回している");
  });
}

// 応答は本物の関数に作らせ、関数と画面のつながりまで確かめる（issue #52・#56）
// events は gtag に渡した引数のすべて。イベント名のほかに何も送っていないことも、これで確かめる
const UNAVAILABLE_SCREEN = {
  err: "ただいま準備中どす。少し待っておくれやす。",
  capnoticeHidden: false,
  capreachedHidden: true,
  events: [["event", "convert_unavailable"]],
};
for (const [name, situation, expected] of [
  ["上限到達", { usedToday: 250 }, { err: "", capnoticeHidden: false, capreachedHidden: false, events: [["event", "convert_daily_cap"]] }],
  ["Blobs 障害", { blobsDown: true }, UNAVAILABLE_SCREEN],
  ["API キー未設定", { apiKeyMissing: true }, UNAVAILABLE_SCREEN],
]) {
  test(`${name}で止まったとき、画面の案内と計測が状況に合う`, async () => {
    for (const method of ["log", "warn"]) mock.method(console, method, () => {});
    const { response } = await convertInProduction(situation);
    const events = [];
    window.gtag = (...args) => events.push(args);
    await convertWith(() => response);
    const screen = {
      err: $("err").textContent,
      capnoticeHidden: $("capnotice").hidden,
      capreachedHidden: $("capreached").hidden,
      events,
    };
    assert.deepEqual(screen, expected);
    assert.equal($("btn").disabled, false);

    await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
    assert.equal($("err").textContent, "");
    assert.equal($("capnotice").hidden, true, "変換できたのに、止まったときの案内が残っている");
  });
}

test("障害と上限が続けて起きても、案内は後のほうに合う", async () => {
  await convertWith(json({ error: "準備中どす。", code: UNAVAILABLE_CODE }, 503));
  await convertWith(json({ error: "店じまいどす。", code: DAILY_CAP_CODE }, 503));
  assert.equal($("err").textContent, "");
  assert.equal($("capreached").hidden, false);
  await convertWith(json({ error: "準備中どす。", code: UNAVAILABLE_CODE }, 503));
  assert.equal($("err").textContent, "準備中どす。");
  assert.equal($("capreached").hidden, true);
});

test("例文の本音は、上限到達後でも API と Turnstile を使わずに答え、convert とは別に数える", async () => {
  await convertWith(json({ error: "店じまいどす。", code: DAILY_CAP_CODE }, 503));
  const events = [];
  window.gtag = (...args) => events.push(args);
  window.turnstile.getResponse = () => assert.fail("Turnstile を使っている");
  $("sharestatus").textContent = "前の案内";
  const [{ honne, answers }] = PRESETS;
  $("input").value = honne;
  await $("btn").onclick();
  assert.ok(answers.includes($("ikezu").textContent));
  assert.equal($("result").classList.contains("show"), true);
  assert.equal($("capnotice").hidden, true);
  assert.equal($("err").textContent, "");
  assert.deepEqual(sentTokens, ["token-1"], "例文で API を呼んでいる");
  assert.deepEqual(events, [["event", "convert_preset"]]);
  assert.equal($("sharestatus").textContent, "", "前の結果のシェア案内が残っている");
  let shared;
  window.open = (url) => { shared = new URL(url).searchParams.get("text"); };
  $("share").onclick();
  assert.ok(shared.includes(honne) && shared.includes($("ikezu").textContent), "シェア文が例文の結果と違う");
});
