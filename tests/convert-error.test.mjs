// 変換に失敗したときの案内（issue #40）。ブラウザの英語の例外文を画面に出さない。
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { AI_FAILED_CODE, DAILY_CAP_CODE, TURNSTILE_REJECTED_CODE, UNAVAILABLE_CODE, convertErrorMessage } from "../web/public/convert-error.mjs";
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
// 例文ボタン・結果のコピー・見える位置まで動かす処理の画面テストも、この代役を使うためここに置く
const publicDir = new URL("../web/public/", import.meta.url);
const saved = {};
function stub(name, value) {
  saved[name] ??= Object.getOwnPropertyDescriptor(globalThis, name) ?? null;
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
const VIEW_HEIGHT = 640;
let elements, replies, sentTokens, resets, widget, script, scrolls, loads = 0;

function fakeElement() {
  const classes = new Set();
  return {
    value: "",
    textContent: "",
    maxLength: 50,
    hidden: true,
    disabled: false,
    offsetTop: 0,
    offsetHeight: 0,
    offsetParent: null,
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
  resets = [];
  scrolls = [];
  let token = 1;
  stub("window", {
    turnstile: {
      render: (_, params) => { widget = params; return "widget-1"; },
      getResponse: () => `token-${token}`,
      reset: (id) => { resets.push(id); token++; },
    },
    scrollY: 0,
    innerHeight: VIEW_HEIGHT,
    visualViewport: { get pageTop() { return window.scrollY; }, height: VIEW_HEIGHT },
    matchMedia: () => ({ matches: false }),
    scrollTo: (options) => scrolls.push(options),
  });
  stub("document", {
    getElementById: $,
    createElement: fakeElement,
    querySelectorAll: () => [],
    head: { appendChild: (el) => { script = el; } },
  });
  stub("fetch", async (url, init) => {
    assert.equal(url, "/api/convert");
    sentTokens.push(JSON.parse(init.body).turnstileToken);
    return replies.shift()();
  });
  await openScreen();
  window.onTurnstileLoad(); // 確認の部品が読み込めた状態から始める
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

// gtag に渡した引数のすべてを記録する
function recordEvents() {
  const events = [];
  window.gtag = (...args) => events.push(args);
  return events;
}

async function convertWith(reply) {
  replies.push(reply);
  $("input").value = "そろそろ帰ってほしい";
  await $("btn").onclick();
}
const showPreset = () => { $("input").value = PRESETS[0].honne; return $("btn").onclick(); };

for (const [name, reply, message] of [
  ["通信断", offline, NETWORK_MESSAGE],
  ["応答の途中で回線切れ", cutMidway, NETWORK_MESSAGE],
  ["JSON でない 502", () => new Response("Internal Error", { status: 502 }), SERVER_MESSAGE],
  ["JSON でない 200", () => new Response("<html></html>", { status: 200 }), SERVER_MESSAGE],
  ["本文が null の 502", json(null, 502), SERVER_MESSAGE],
  ["error の無い 502", json({}, 502), SERVER_MESSAGE],
  ["JSON の 502", json({ error: "ただいま思案中どす。少し待っておくれやす。" }, 502), "ただいま思案中どす。少し待っておくれやす。"],
  ["期限切れなどでトークンを断った 403", json({ error: "確認に失敗しましたわ。", code: TURNSTILE_REJECTED_CODE }, 403), "確認に失敗しましたわ。"],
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
  ["上限到達", { usedToday: 500 }, { err: "", capnoticeHidden: false, capreachedHidden: false, events: [["event", "convert_daily_cap"]] }],
  ["Blobs 障害", { blobsDown: true }, UNAVAILABLE_SCREEN],
  ["API キー未設定", { apiKeyMissing: true }, UNAVAILABLE_SCREEN],
]) {
  test(`${name}で止まったとき、画面の案内と計測が状況に合う`, async () => {
    for (const method of ["log", "warn"]) mock.method(console, method, () => {});
    const { response } = await convertInProduction(situation);
    const events = recordEvents();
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

// ── 計測だけを足した失敗（issue #58）。案内文は元のまま、理由ごとに名前だけを送る ──
for (const [name, situation, err, event] of [
  ["人の確認で断った 403", { turnstile: () => Response.json({ success: false }) }, "確認に失敗しましたわ。もういっぺん試しておくれやす。", "convert_turnstile_rejected"],
  ["Claude API の失敗の 502", { anthropic: () => new Response("", { status: 529 }) }, "ただいま思案中どす。少し待っておくれやす。", "convert_ai_failed"],
]) {
  test(`${name}: 案内文は変えず、${event} だけを送る`, async () => {
    for (const method of ["log", "warn"]) mock.method(console, method, () => {});
    const { response } = await convertInProduction(situation);
    const events = recordEvents();
    await convertWith(() => response);
    assert.equal($("err").textContent, err);
    assert.equal($("capnotice").hidden, true);
    assert.deepEqual(events, [["event", event]]);
  });
}

for (const [name, reply] of [
  ["許可外オリジンの 403", json({ error: "どちらさんどす？" }, 403)],
  ["Netlify 自身が返す 502", () => new Response("Internal Error", { status: 502 })],
  ["識別子の無い JSON の 502", json({ error: "x" }, 502)],
  ["番号と識別子が食い違う応答", json({ error: "x", code: AI_FAILED_CODE }, 403)],
  ["番号と識別子が食い違う応答（逆）", json({ error: "x", code: TURNSTILE_REJECTED_CODE }, 502)],
  ["IP ごとの制限の 429", json({ error: "x" }, 429)],
  ["通信断", offline],
]) {
  test(`${name}では、障害のイベントを送らない`, async () => {
    const events = recordEvents();
    await convertWith(reply);
    assert.deepEqual(events, []);
  });
}

// ── 確認の部品の失敗と確認中の出し分け（issue #58・#76）──
const CHECKING_MESSAGE = "確認中どす。もういっぺん押しておくれやす。";
// オーナーが決めた文言（2026-12-29・issue #76）。変えるときはオーナーの確認が要る
const TURNSTILE_FAILED_MESSAGE = "人の確認がうまくいきまへん。ページを読み込み直すか、広告ブロックを切って試しておくれやす。";
const noToken = () => { window.turnstile.getResponse = () => undefined; };
const failCheck = () => { noToken(); widget["error-callback"]("300010"); }; // 番号は Turnstile のエラーの例
// 確認が通った状態にする。確認中に押した分の、使われなかった応答も捨てる
const passCheck = (getResponse) => {
  replies = [];
  window.turnstile.getResponse = getResponse;
  widget.callback("token");
};
// どれも変換 API は呼ばれない
for (const [name, breakWidget] of [
  ["スクリプトを読み込めない", async () => { delete window.turnstile; await openScreen(); script.onerror(); }],
  ["スクリプトが空のファイルに差し替えられている", async () => { delete window.turnstile; await openScreen(); script.onload(); }],
  ["表示の処理が例外で終わる", async () => {
    window.turnstile.render = () => { throw new Error("render"); };
    window.turnstile.getResponse = window.turnstile.reset = () => assert.fail("部品が無いのに呼んでいる");
    await openScreen();
    assert.throws(() => window.onTurnstileLoad(), /render/);
  }],
  ["表示の処理が部品を返さない", async () => {
    window.turnstile.render = () => undefined;
    window.turnstile.getResponse = window.turnstile.reset = () => assert.fail("部品が無いのに呼んでいる");
    await openScreen();
    window.onTurnstileLoad();
  }],
  ["確認がエラーで終わる", failCheck],
  ["ブラウザが対応していない", () => { noToken(); widget["unsupported-callback"](); }],
]) {
  test(`確認の部品: ${name} → 失敗の文と変換を使わないページへの案内を出し、convert_turnstile_failed だけを送る`, async () => {
    await breakWidget();
    const events = recordEvents();
    await convertWith(offline);
    assert.equal($("err").textContent, TURNSTILE_FAILED_MESSAGE);
    assert.equal($("capnotice").hidden, false);
    assert.equal($("capreached").hidden, true);
    assert.deepEqual(events, [["event", "convert_turnstile_failed"]]);
    assert.deepEqual(sentTokens, []);
  });
}

for (const [name, wait] of [
  ["読み込み中", async () => { delete window.turnstile; await openScreen(); }],
  ["読み込みが終わり、表示を待っている", async () => { await openScreen(); script.onload(); noToken(); }],
  ["確認中", noToken],
  ["失敗のあと確認が通り、次の確認を待っている", () => { failCheck(); widget.callback("token"); }],
]) {
  test(`確認の部品: ${name}なら、待てば使えるので確認中の文だけを出し、イベントを送らない`, async () => {
    await wait();
    const events = recordEvents();
    await convertWith(offline);
    assert.equal($("err").textContent, CHECKING_MESSAGE);
    assert.equal($("capnotice").hidden, true);
    assert.deepEqual(events, []);
  });
}

test("確認の部品: 確認中に続けて押してもやり直さず、通ったあとに押すと変換できる（issue #81）", async () => {
  const { getResponse } = window.turnstile;
  noToken();
  for (let i = 0; i < 3; i++) {
    await convertWith(offline);
    assert.equal($("err").textContent, CHECKING_MESSAGE);
  }
  assert.deepEqual(resets, [], "確認中なのに、最初からやり直している");
  assert.deepEqual(sentTokens, [], "確認が通っていないのに変換 API を呼んでいる");

  passCheck(getResponse);
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  assert.equal($("ikezu").textContent, "ええ時計してはりますなぁ。");
  assert.deepEqual(sentTokens, ["token-1"]);
});

test("確認の部品: 失敗のあとに押すと 1 回だけやり直し、また失敗するまでは確認中として扱う", async () => {
  const events = recordEvents();
  failCheck();
  await convertWith(offline);
  await convertWith(offline);
  assert.deepEqual(resets, ["widget-1"], "やり直しの途中で、また最初からやり直している");
  assert.equal(events.length, 1);
  assert.equal($("err").textContent, CHECKING_MESSAGE);
  assert.equal($("capnotice").hidden, false, "前に出した案内のリンクが消えている");
  widget["error-callback"]("300010");
  await convertWith(offline);
  assert.equal(events.length, 2);
  assert.deepEqual(resets, ["widget-1", "widget-1"]);
  assert.equal($("err").textContent, TURNSTILE_FAILED_MESSAGE);
});

test("確認の部品: 失敗の案内のあとに確認が通れば、案内を消してふつうに変換する", async () => {
  const { getResponse } = window.turnstile;
  failCheck();
  await convertWith(offline);
  assert.equal($("err").textContent, TURNSTILE_FAILED_MESSAGE);
  assert.deepEqual(sentTokens, [], "確認が通っていないのに変換 API を呼んでいる");

  passCheck(getResponse);
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  assert.equal($("err").textContent, "");
  assert.equal($("capnotice").hidden, true);
  assert.equal($("ikezu").textContent, "ええ時計してはりますなぁ。");
  assert.deepEqual(sentTokens, ["token-2"]);
});

test("確認の部品: 上限到達のあとに失敗したら、上限の文は隠す", async () => {
  await convertWith(json({ error: "店じまいどす。", code: DAILY_CAP_CODE }, 503));
  assert.equal($("capreached").hidden, false);
  failCheck();
  await convertWith(offline);
  assert.equal($("capnotice").hidden, false);
  assert.equal($("capreached").hidden, true);
});

test("確認の部品: 結果を出したあとに失敗しても、結果は消さない", async () => {
  await showPreset();
  failCheck();
  await convertWith(offline);
  assert.equal($("err").textContent, TURNSTILE_FAILED_MESSAGE);
  assert.equal($("result").classList.contains("show"), true);
});

test("確認の部品: エラーのあとでもトークンがあれば、これまでどおり変換する", async () => {
  widget["error-callback"]("300010");
  const events = recordEvents();
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  assert.deepEqual(events, [["event", "convert"]]);
});

test("確認の部品: エラーの知らせに値を返さない（返すと Turnstile が警告を出さなくなる）", () => {
  assert.equal(widget["error-callback"]("300010"), undefined);
});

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
  const events = recordEvents();
  window.turnstile.getResponse = () => assert.fail("Turnstile を使っている");
  $("sharestatus").textContent = "前の案内";
  const [{ honne, answers }] = PRESETS;
  await showPreset();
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

// ── 結果のコピー（issue #60）──
// navigator は Node にもあるので、クリップボードだけを持つ代役に置き換える
function recordClipboard() {
  const copied = [];
  stub("navigator", { clipboard: { writeText: async (text) => { copied.push(text); } } });
  return copied;
}

test("「コピー」は一言だけを写し、その後にだけ、本音と目印つき URL を付けたコピーが出る", async () => {
  const copied = recordClipboard();
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  const events = recordEvents();
  assert.equal($("copylink").hidden, true, "「コピー」を押す前に出ている");

  $("copy").onclick();
  assert.deepEqual(copied, ["ええ時計してはりますなぁ。"]);
  assert.equal($("copylink").hidden, false);

  $("copylink").onclick();
  assert.equal(
    copied[1],
    "本音：そろそろ帰ってほしい\nいけず：ええ時計してはりますなぁ。\n\n#いけず変換所\nhttps://ikezu.gatowostudio.com/?utm_source=copy",
  );
  assert.deepEqual(events, [["event", "copy_ikezu"], ["event", "copy_with_link"]]); // 本音は送らない
});

test("リンク付きコピーと X シェアの文は同じで、X に渡す URL には目印を付けない", async () => {
  const copied = recordClipboard();
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  let params;
  window.open = (url) => { params = new URL(url).searchParams; };
  $("share").onclick();
  $("copylink").onclick();
  assert.ok(copied[0].startsWith(params.get("text") + "\n"));
  assert.equal(params.get("url"), "https://ikezu.gatowostudio.com");
});

test("リンク付きコピーは、変換し直すと消える（成功・失敗・例文のどれでも）", async () => {
  recordClipboard();
  const again = {
    成功: () => convertWith(json({ ikezu: "お元気でよろしおすなぁ。" }, 200)),
    失敗: () => convertWith(offline),
    例文: showPreset,
  };
  for (const [name, convertAgain] of Object.entries(again)) {
    await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
    $("copy").onclick();
    assert.equal($("copylink").hidden, false);
    await convertAgain();
    assert.equal($("copylink").hidden, true, name);
  }
});

// ── 出したものが画面の外なら、見える位置まで動かす（issue #77）──
// 位置は 360×640 の画面で測った値。Node ではレイアウトされないので、代役に持たせる。
// 出ていない要素はブラウザと同じく 0 を返す（出す前に測る誤りに気づけるように）
function place(id, { top, bottom }, isShown, parent = { top: 0, element: null }) {
  Object.defineProperties($(id), {
    offsetTop: { get: () => (isShown() ? top - parent.top : 0) },
    offsetHeight: { get: () => (isShown() ? bottom - top : 0) },
    offsetParent: { get: () => (isShown() ? parent.element : null) },
  });
}
const RESULT = { top: 725, bottom: 725 + 398 };
const IKEZU = { top: RESULT.top + 59, bottom: RESULT.top + 59 + 108 }; // 結果の中の一言
const ERR = { top: 719, bottom: 719 + 40 };
const NOTICE = { top: 775, bottom: 775 + 174 };
beforeEach(() => {
  const resultShown = () => $("result").classList.contains("show");
  place("result", RESULT, resultShown);
  place("ikezu", IKEZU, resultShown, { top: RESULT.top, element: $("result") });
  place("err", ERR, () => $("err").textContent !== "");
  place("capnotice", NOTICE, () => !$("capnotice").hidden);
});
const unavailable = json({ error: "準備中どす。", code: UNAVAILABLE_CODE }, 503);
const dailyCap = json({ error: "店じまいどす。", code: DAILY_CAP_CODE }, 503);
const MARGIN = 12;

for (const [name, show, bottom] of [
  ["例文の結果", showPreset, RESULT.bottom],
  ["変換の結果", () => convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200)), RESULT.bottom],
  ["失敗の案内", () => convertWith(offline), ERR.bottom],
  ["確認中の案内", () => { noToken(); return convertWith(offline); }, ERR.bottom],
  ["上限到達の案内", () => convertWith(dailyCap), NOTICE.bottom],
  ["停止中の案内（エラー文と案内の両方）", () => convertWith(unavailable), NOTICE.bottom],
  ["人の確認の失敗の案内（エラー文と案内の両方）", () => { failCheck(); return convertWith(offline); }, NOTICE.bottom],
]) {
  test(`${name}: 画面の下に出たら、下端が見える所まで 1 回だけ動かす`, async () => {
    await show();
    assert.deepEqual(scrolls, [{ top: bottom + MARGIN - VIEW_HEIGHT, behavior: "smooth" }]);
  });

  test(`${name}: 全部見えているときは動かさない`, async () => {
    window.scrollY = 700;
    await show();
    assert.deepEqual(scrolls, []);
  });
}

test("結果: 一言が見えていれば、下のボタンが画面の外でも動かさない。1px でも切れていれば動かす", async () => {
  window.scrollY = IKEZU.bottom - VIEW_HEIGHT;
  await showPreset();
  assert.deepEqual(scrolls, []);
  window.scrollY -= 1;
  await showPreset();
  assert.equal(scrolls.length, 1);
});

test("停止中: エラー文だけが見えていても、下の案内が画面の外なら動かす", async () => {
  window.scrollY = 200;
  await convertWith(unavailable);
  assert.equal(scrolls.length, 1);
});

test("停止中: 下の案内だけが見えていて、エラー文が画面の上に隠れていても動かす", async () => {
  window.scrollY = ERR.bottom + 1;
  await convertWith(unavailable);
  assert.deepEqual(scrolls.map(({ top }) => top), [ERR.top - MARGIN]);
});

test("画面より上に出たときと、画面に入りきらないときは、上端をそろえる", async () => {
  window.scrollY = 2000;
  await showPreset();
  window.scrollY = 0;
  window.visualViewport.height = 300;
  await showPreset();
  assert.deepEqual(scrolls.map(({ top }) => top), [RESULT.top - MARGIN, RESULT.top - MARGIN]);
});

test("画面より上に出て、ブラウザが scrollY をずらしても、結果の位置へ動かす", async () => {
  // Firefox の動き。読んでいた所を保つための補正が、要素を測った時点で入り、visualViewport にはその後で反映される
  window.scrollY = 2000;
  const shift = 415; // 360×640 の Firefox で測ったずれ
  const { get: offsetTop } = Object.getOwnPropertyDescriptor($("ikezu"), "offsetTop");
  Object.defineProperty($("ikezu"), "offsetTop", { get: () => { window.scrollY = 2000 + shift; return offsetTop(); } });
  await showPreset();
  assert.deepEqual(scrolls.map(({ top }) => top), [RESULT.top - MARGIN]);
});

test("動きを減らす設定の端末では、なめらかに動かさず、すぐ移す", async () => {
  window.matchMedia = (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" });
  await showPreset();
  assert.deepEqual(scrolls.map(({ behavior }) => behavior), ["instant"]);
});

// 見えている範囲が 200〜700 のとき。scrollY がずれを含むブラウザでも含まないブラウザでも、見えている範囲は同じだけ動く
for (const [name, scrollY] of [["含まない", 0], ["含む", 200]]) {
  test(`拡大中やキーボードの表示中は、実際に見えている範囲で判定して動かす（scrollY がずれを${name}ブラウザ）`, async () => {
    window.scrollY = scrollY;
    window.visualViewport = { pageTop: 200, height: 500 };
    await showPreset();
    const moved = RESULT.bottom + MARGIN - (200 + 500);
    assert.deepEqual(scrolls.map(({ top }) => top), [scrollY + moved]);
    window.visualViewport.pageTop = IKEZU.top; // 一言の上端が、見えている範囲の上端にちょうど来る
    await showPreset();
    assert.equal(scrolls.length, 1);
  });
}

test("visualViewport の無いブラウザでも、変換の成功を失敗と案内しない", async () => {
  delete window.visualViewport;
  await convertWith(json({ ikezu: "ええ時計してはりますなぁ。" }, 200));
  assert.equal($("err").textContent, "");
  assert.deepEqual(scrolls.map(({ top }) => top), [RESULT.bottom + MARGIN - VIEW_HEIGHT]);
});
