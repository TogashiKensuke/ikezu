// フレーズカード（/card/<scene>/）。選んだ一言を Canvas（1200x630）に描き、シェア／保存する。
// 計測は card_scene_view / card_generate / card_share の 3 イベントだけ（パラメータなし）。
const track = (name) => window.gtag?.("event", name);
const $ = (id) => document.getElementById(id);
const SERIF = "'Shippori Mincho B1', 'Hiragino Mincho ProN', 'Yu Mincho', serif";

const list = $("card-list");
const preview = $("card-preview");
const canvas = $("card-canvas");
const status = $("card-status");
let current = null;

// 幅に収まるように 1 文字ずつ折り返す（日本語向け）。最大行数を超えたら末尾を省略する
function wrap(g, text, maxWidth, maxLines) {
  const lines = [];
  let line = "";
  for (const ch of text) {
    if (g.measureText(line + ch).width > maxWidth && line) {
      lines.push(line);
      line = ch;
    } else {
      line += ch;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = lines[maxLines - 1].replace(/.$/, "…");
  }
  return lines;
}

function drawCard(item) {
  const g = canvas.getContext("2d");
  g.clearRect(0, 0, 1200, 630);
  g.fillStyle = "#f3ece0";
  g.fillRect(0, 0, 1200, 630);
  g.strokeStyle = "#16324f";
  g.lineWidth = 6;
  g.strokeRect(30, 30, 1140, 570);
  g.textAlign = "center";
  g.fillStyle = "#b7410e";
  g.font = `600 32px ${SERIF}`;
  g.fillText(`京都弁フレーズカード ／ ${item.scene}`, 600, 105);
  g.fillStyle = "#16324f";
  g.font = `700 54px ${SERIF}`;
  wrap(g, `「${item.phrase}」`, 1000, 2).forEach((l, i) => g.fillText(l, 600, 210 + i * 72));
  g.fillStyle = "#3a352c";
  g.font = `400 30px ${SERIF}`;
  wrap(g, `込められがちな気持ち：${item.honne}`, 1000, 2).forEach((l, i) => g.fillText(l, 600, 400 + i * 44));
  g.font = `400 26px ${SERIF}`;
  g.fillStyle = "#5b5345";
  g.fillText("※ 意味は場面や話す人で変わります。ネタとして楽しむものどす", 600, 520);
  g.fillStyle = "#8a8170";
  g.font = `400 28px ${SERIF}`;
  g.fillText("いけず変換所  ikezu.gatowostudio.com", 600, 565);
}

async function make(section) {
  try {
    await document.fonts?.load("700 40px 'Shippori Mincho B1'");
  } catch { /* フォントなしでも描ける */ }
  current = { scene: list.dataset.scene, phrase: section.dataset.phrase, honne: section.dataset.honne };
  drawCard(current);
  track("card_generate");
  status.textContent = "";
  preview.hidden = false;
  preview.scrollIntoView({ block: "start" });
}

async function share() {
  if (!current) return;
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) {
    status.textContent = "画像をつくれまへんどした。お手数ですがもう一度お試しください。";
    return;
  }
  track("card_share");
  const file = new File([blob], "ikezu-card.png", { type: "image/png" });
  const data = { files: [file], text: `京都弁フレーズカード：「${current.phrase}」`, url: location.href };
  if (navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return;
    } catch (e) {
      if (e?.name === "AbortError") return; // ユーザーが閉じただけ
    }
  }
  // Web Share API が使えないときはダウンロードに回す
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: "ikezu-card.png" });
  document.body.append(a);
  a.click();
  // 即 revoke すると一部ブラウザでダウンロードが中断されるため遅らせる
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(a.href);
  }, 1000);
  status.textContent = "画像を保存しました。お好きなSNSに貼ってシェアしておくれやす。";
}

track("card_scene_view");
list.addEventListener("click", (e) => {
  const btn = e.target.closest(".card-make");
  if (btn) make(btn.closest(".card-item"));
});
$("card-share").addEventListener("click", share);
