// 文字と背景の明るさの差（コントラスト比）が、通常の大きさの文字の基準 4.5（WCAG 2 の達成基準 1.4.3）に届くことを確かめる（issue #78）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const MIN_RATIO = 4.5;
const readPublic = (name) => readFile(new URL(`../web/public/${name}`, import.meta.url), "utf8");

const rgb = (hex) => hex.match(/[0-9a-f]{2}/gi).map((v) => parseInt(v, 16));
function luminance(color) {
  const [r, g, b] = color.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}
const overlay = (top, alpha, bottom) => bottom.map((v, i) => top[i] * alpha + v * (1 - alpha));

test("contrast は白黒で 21、#767676 と白で約 4.54 になる", () => {
  assert.equal(contrast(rgb("#000000"), rgb("#ffffff")), 21);
  assert.equal(contrast(rgb("#767676"), rgb("#ffffff")).toFixed(2), "4.54");
});

// 藍色の結果カード（.result）の上に出る文字。文字の地は、同じ規則に不透明な background があればその色、
// 無ければ、ここに挙げたものは藍色、ほかは枠（.frame）の地とみなす
const ON_INDIGO = [".result-label", ".ikezu", ".action", ".share-status", ".next-links a", ".next-links .sub"];

// 箱ごとに重ねた薄い色（.quiz-choice.is-miss など）までは計算しない
test("styles.css の文字色は、枠・結果カード・ボタンの地の色の上で基準に届く", async () => {
  const css = (await readPublic("styles.css")).replace(/\/\*[\s\S]*?\*\//g, "");
  const vars = Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6})/gi)].map((m) => [m[1], m[2]]));
  // #rrggbb・rgba()・var() を [r, g, b, 不透明度] にする。ほかの書き方は null
  const parseColor = (value) => {
    const hex = vars[value.match(/^var\((--[\w-]+)\)$/)?.[1]] ?? value;
    if (/^#[0-9a-f]{6}$/i.test(hex)) return [...rgb(hex), 1];
    return value.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/)?.slice(1).map(Number) ?? null;
  };
  const over = ([r, g, b, alpha], bottom) => overlay([r, g, b], alpha, bottom);

  // 枠の地は、ページの背景のグラデーションで一番暗い端の色に、半透明の枠を重ねた色で計算する
  const pageEdge = css.match(/radial-gradient\([^;]*(#[0-9a-f]{6}) 100%\)/)?.[1];
  const frame = parseColor(css.match(/\.frame\{[^}]*background:([^;]+);/)?.[1] ?? "");
  assert.ok(pageEdge && frame, "背景の色を読み取れない");
  const frameGround = over(frame, rgb(pageEdge));
  const indigo = rgb(vars["--indigo"]);

  const checked = [];
  for (const [, rawSelector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = rawSelector.trim();
    const value = body.match(/(?<![\w-])color:\s*([^;]+)/)?.[1].trim();
    if (!value) continue;
    const color = parseColor(value);
    assert.ok(color, `${selector} の文字色 ${value} を読み取れない（#rrggbb・rgba()・:root の変数で書く）`);
    const own = parseColor(body.match(/(?<![\w-])background:\s*([^;]+)/)?.[1].trim() ?? "");
    const ground = own?.[3] === 1 ? own.slice(0, 3) : ON_INDIGO.includes(selector) ? indigo : frameGround;
    const ratio = contrast(over(color, ground), ground);
    assert.ok(ratio >= MIN_RATIO, `${selector} の ${value} は ${ratio.toFixed(2)}（藍色の結果カードの上の文字なら ON_INDIGO に足す）`);
    checked.push(selector);
  }
  for (const selector of ["footer", ...ON_INDIGO]) assert.ok(checked.includes(selector), `${selector} の文字色が見つからない`);
});

// card.js と quiz.js は読み込むと DOM を触るため、ソースを調べる。最初の fillStyle が背景、残りが文字の色
test("画像カードの文字色は、カードの背景の上で基準に届く", async () => {
  // 画像カードを増やしたら、ここに足す
  for (const name of ["result-card.mjs", "card.js", "quiz.js"]) {
    const js = await readPublic(name);
    const [background, ...textColors] = [...js.matchAll(/fillStyle = "(#[0-9a-f]{6})"/gi)].map((m) => m[1]);
    assert.equal(js.match(/fillStyle/g)?.length, textColors.length + 1, `${name} に読み取れない fillStyle がある`);
    assert.match(js, new RegExp(`fillStyle = "${background}";\\s*g\\.fillRect\\(0, 0,`), `${name} の最初の fillStyle が背景ではない`);
    assert.ok(textColors.length > 0, `${name} の文字色を読み取れない`);
    for (const color of textColors) {
      const ratio = contrast(rgb(color), rgb(background));
      assert.ok(ratio >= MIN_RATIO, `${name} の ${color} は ${ratio.toFixed(2)}`);
    }
  }
});
