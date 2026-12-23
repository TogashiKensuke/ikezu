// 変換結果カードの画像共有（issue #19）。本音が共有 URL・共有文・ファイル名に漏れないことと、長い文の折り返しを確かめる。
import { test, mock, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { FONT_WAIT_MS, drawResultCard, shareResultCard } from "../web/public/result-card.mjs";
import { SITE_URL, shareCanvas, wrapText } from "../web/public/share-image.js";

const HONNE = "そろそろ帰ってほしい";
const IKEZU = "ええ時計してはりますなぁ。";
const PAGE_URL = `https://ikezu.gatowostudio.com/?q=${encodeURIComponent(HONNE)}`;

// 文字幅＝文字サイズ（全角相当）とみなす Canvas の代わり。描いた文字と位置を記録する
function fakeCanvas({ blob = new Blob(["png"]) } = {}) {
  const drawn = [];
  const g = {
    font: "",
    fillRect() {},
    strokeRect() {},
    measureText: (s) => ({ width: Array.from(s).length * fontSize(g.font) }),
    fillText: (text, x, y) => drawn.push({ text, x, y, size: fontSize(g.font) }),
  };
  return { drawn, getContext: () => g, toBlob: (done) => done(blob) };
}
const fontSize = (font) => Number(font.match(/(\d+)px/)[1]);

const saved = {};
let canvas, links, shared;
function stub(name, value) {
  saved[name] ??= Object.getOwnPropertyDescriptor(globalThis, name) ?? null;
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
const stubNavigator = (share, canShare = () => true) => stub("navigator", { share, canShare });

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] }); // 保存後の後片付け（1 秒後）は待たない
  canvas = fakeCanvas();
  links = [];
  shared = [];
  stub("location", { href: PAGE_URL });
  stub("document", {
    createElement: (tag) => {
      if (tag === "canvas") return canvas;
      const a = { clicked: false, click() { this.clicked = true; }, remove() {} };
      links.push(a);
      return a;
    },
    body: { append() {} },
  });
  stubNavigator(async (data) => { shared.push(data); });
});
afterEach(() => {
  mock.timers.reset();
  for (const [name, desc] of Object.entries(saved)) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete globalThis[name];
    delete saved[name];
  }
});

test("共有データの URL・文・ファイル名に本音が入らない（?q= 付きの画面から共有しても）", async () => {
  assert.equal(await shareResultCard(HONNE, IKEZU, {}), true);
  assert.equal(shared.length, 1);
  const { url, text, files } = shared[0];
  assert.equal(url, SITE_URL);
  for (const value of [url, text, files[0].name]) assert.ok(!decodeURIComponent(value).includes(HONNE), value);
  assert.equal(files[0].type, "image/png");
  // 画像には本音 → いけずの順で両方が入る
  const y = (text) => canvas.drawn.find((d) => d.text === text)?.y;
  assert.ok(y(HONNE) < y(`「${IKEZU}」`));
});

test("SITE_URL は site.json の url と一致する", async () => {
  const site = JSON.parse(await readFile(new URL("../web/_data/site.json", import.meta.url), "utf8"));
  assert.equal(SITE_URL, site.url);
});

test("画像共有に対応しない環境・共有に失敗した環境では保存に回り、案内を出す", async () => {
  const unsupported = () => stub("navigator", {});
  const refused = () => stubNavigator(undefined, () => false);
  const failed = () => stubNavigator(async () => { throw new DOMException("x", "NotAllowedError"); });
  for (const setup of [unsupported, refused, failed]) {
    setup();
    links = [];
    const status = {};
    assert.equal(await shareResultCard(HONNE, IKEZU, status), true);
    assert.equal(links.length, 1);
    assert.ok(links[0].clicked);
    assert.ok(!links[0].download.includes(HONNE));
    assert.match(status.textContent, /保存しました/);
  }
});

test("共有を閉じただけなら保存せず false、画像を作れなければ案内を出して false", async () => {
  stubNavigator(async () => { throw new DOMException("x", "AbortError"); });
  assert.equal(await shareResultCard(HONNE, IKEZU, {}), false);
  assert.equal(links.length, 0);

  canvas = fakeCanvas({ blob: null });
  const status = {};
  assert.equal(await shareResultCard(HONNE, IKEZU, status), false);
  assert.match(status.textContent, /つくれまへん/);
});

test("フォントの読み込みが終わらなくても、打ち切って共有に進む", async () => {
  document.fonts = { load: () => new Promise(() => {}) };
  const done = shareResultCard(HONNE, IKEZU, {});
  mock.timers.tick(FONT_WAIT_MS);
  assert.equal(await done, true);
  assert.equal(shared.length, 1);
});

test("カード・クイズの共有は、呼び出し側が渡したページの URL を載せる", async () => {
  await shareCanvas(canvas, "ikezu-quiz.png", "text", {}, "https://ikezu.gatowostudio.com/quiz/");
  assert.equal(shared[0].url, "https://ikezu.gatowostudio.com/quiz/");
  for (const name of ["card.js", "quiz.js"]) {
    const js = await readFile(new URL(`../web/public/${name}`, import.meta.url), "utf8");
    assert.match(js, /await shareCanvas\(.*, location\.href\);/, `${name} が今のページの URL を渡していない`);
  }
});

test("本音もいけずも、長い文でも省略されずに枠内へ収まり、行が重ならない", () => {
  // 50 字は入力上限。いけずは 20〜40 字目安だが、指示より長い返答も想定する
  for (const [h, i] of [[1, 1], [10, 30], [50, 40], [50, 80], [50, 160]]) {
    const c = fakeCanvas();
    const honne = "本".repeat(h);
    const ikezu = "嫌".repeat(i);
    drawResultCard(c, honne, ikezu);
    const all = c.drawn.map((d) => d.text).join("");
    assert.equal(all.split("本").length - 1, h + 1, `本音 ${h} 字`); // +1 は見出しの「本音」
    assert.equal(all.split("嫌").length - 1, i, `いけず ${i} 字`);
    const rows = c.drawn.toSorted((a, b) => a.y - b.y);
    rows.forEach((d, n) => {
      const half = (Array.from(d.text).length * d.size) / 2;
      assert.ok(d.x - half >= 33 && d.x + half <= 1167, `横にはみ出し: ${d.text}`);
      assert.ok(d.y - d.size >= 33 && d.y <= 597, `縦にはみ出し: ${d.text}`);
      if (n > 0) assert.ok(d.y - d.size >= rows[n - 1].y, `行が重なる: ${rows[n - 1].text} / ${d.text}`);
    });
  }
});

test("極端に長いいけずは末尾を省略し、枠からはみ出さない", () => {
  const c = fakeCanvas();
  drawResultCard(c, HONNE, "嫌".repeat(600));
  const lines = c.drawn.filter((d) => d.text.includes("嫌"));
  assert.ok(lines.at(-1).text.endsWith("…"));
  assert.ok(lines.at(-1).y < 500);
});

test("入力の改行は空白にして描く", () => {
  const c = fakeCanvas();
  drawResultCard(c, "一行目\n二行目", IKEZU);
  assert.ok(c.drawn.some((d) => d.text === "一行目 二行目"));
});

test("wrapText は幅で折り返し、絵文字を途中で切らず、行数を超えたら省略する", () => {
  const g = { measureText: (s) => ({ width: Array.from(s).length }) };
  assert.deepEqual(wrapText(g, "あいうえお", 2), ["あい", "うえ", "お"]);
  assert.deepEqual(wrapText(g, "😀😀😀", 2), ["😀😀", "😀"]);
  assert.deepEqual(wrapText(g, "あいうえお", 2, 2), ["あい", "う…"]);
  assert.deepEqual(wrapText(g, "", 2), []);
});

// app.js は読み込むと DOM を触るため、ソースを調べる
test("変換画面の計測はイベント名だけを送る（本音・いけずを載せない）", async () => {
  const app = await readFile(new URL("../web/public/app.js", import.meta.url), "utf8");
  const calls = [...app.matchAll(/(?<!function )trackEvent\(([^)]*)\)/g)].map((m) => m[1]);
  assert.ok(calls.includes('"share_image"'));
  for (const arg of calls) assert.match(arg, /^("[a-z_]+"|name)$/);
  assert.equal(app.match(/gtag\?\.\(/g).length, 1, "trackEvent 以外から送っている");
});
