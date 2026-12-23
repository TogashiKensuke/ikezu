// 変換結果カード（本音 → いけず）。端末の Canvas に描いて共有／保存する（app.js が使う）。
// ⚠️ 本音は画像の中にだけ入れる。共有 URL・共有文・ファイル名には載せない（tests/result-card.test.mjs で固定）。
import { SERIF, SITE_URL, shareCanvas, wrapText } from "./share-image.js";

const WIDTH = 1200;
const HEIGHT = 630;
const CENTER_X = WIDTH / 2;
const TEXT_WIDTH = 1000;
const LINE_HEIGHT = 1.4;
// 押してから数秒たつとブラウザが共有を拒む（保存に回ってしまう）ため、フォント待ちはここで打ち切る
export const FONT_WAIT_MS = 1500;

const HONNE_LABEL = "本音";
const IKEZU_LABEL = "▼ いけずに言うと";
const NOTE = "※ ネタとして楽しむ言葉遊びどす";
const CREDIT = "いけず変換所  ikezu.gatowostudio.com";

// height に収まる最大の文字サイズで折り返す（sizes は大きい順）。最小サイズでも収まらなければ末尾を省略する
function fitText(g, text, { height, weight, sizes }) {
  const wrapAt = (size, maxLines) => {
    g.font = `${weight} ${size}px ${SERIF}`;
    return { size, lines: wrapText(g, text, TEXT_WIDTH, maxLines) };
  };
  for (const size of sizes) {
    const fitted = wrapAt(size);
    if (fitted.lines.length * size * LINE_HEIGHT <= height) return fitted;
  }
  const smallest = sizes.at(-1);
  return wrapAt(smallest, Math.floor(height / (smallest * LINE_HEIGHT)));
}

// 枠（top から height ぶん）の上下中央に描く
function drawFitted(g, text, box) {
  const { size, lines } = fitText(g, text, box);
  const step = size * LINE_HEIGHT;
  const firstBaseline = box.top + (box.height - lines.length * step) / 2 + size;
  lines.forEach((line, i) => g.fillText(line, CENTER_X, firstBaseline + i * step));
}

const oneLine = (text) => text.replace(/\s+/g, " ").trim(); // 入力欄の改行は Canvas では描けない

export function drawResultCard(canvas, honne, ikezu) {
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext("2d");
  g.fillStyle = "#f3ece0";
  g.fillRect(0, 0, WIDTH, HEIGHT);
  g.strokeStyle = "#16324f";
  g.lineWidth = 6;
  g.strokeRect(30, 30, WIDTH - 60, HEIGHT - 60);
  g.textAlign = "center";

  g.fillStyle = "#b7410e";
  g.font = `600 30px ${SERIF}`;
  g.fillText(HONNE_LABEL, CENTER_X, 90);
  g.fillText(IKEZU_LABEL, CENTER_X, 265);

  g.fillStyle = "#3a352c";
  drawFitted(g, oneLine(honne), { top: 105, height: 110, weight: 400, sizes: [38, 34, 30, 26] });
  g.fillStyle = "#16324f";
  drawFitted(g, `「${oneLine(ikezu)}」`, { top: 285, height: 205, weight: 700, sizes: [56, 48, 40, 34, 28, 24] });

  g.fillStyle = "#5b5345";
  g.font = `400 24px ${SERIF}`;
  g.fillText(NOTE, CENTER_X, 525);
  g.fillStyle = "#8a8170";
  g.font = `400 28px ${SERIF}`;
  g.fillText(CREDIT, CENTER_X, 568);
}

// Web フォントは使う文字の分だけ分割配信されるので、描く文字を渡して読み込む。
// 変換できた時点で呼んでおくと、押してから待たずに済む。失敗しても端末のフォントで描ける
export async function loadCardFonts(honne, ikezu) {
  // 太さと文字の対応は drawResultCard の描画に合わせる
  const textByWeight = { 400: honne + NOTE + CREDIT, 600: HONNE_LABEL + IKEZU_LABEL, 700: `「${ikezu}」` };
  try {
    await Promise.all(
      Object.entries(textByWeight).map(([weight, text]) => document.fonts?.load(`${weight} 40px 'Shippori Mincho B1'`, text)),
    );
  } catch { /* 端末のフォントで描く */ }
}

// 戻り値は shareCanvas と同じ（共有・保存できたら true）
export async function shareResultCard(honne, ikezu, status) {
  await Promise.race([loadCardFonts(honne, ikezu), new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))]);
  const canvas = document.createElement("canvas");
  drawResultCard(canvas, honne, ikezu);
  return shareCanvas(canvas, "ikezu-henkan.png", "本音をいけずに仕立て直してもらいました。 #いけず変換所", status, SITE_URL);
}
