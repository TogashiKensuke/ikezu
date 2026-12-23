// フレーズカード（/card/<scene>/）。選んだ一言を Canvas（1200x630）に描き、シェア／保存する。
// 計測は card_scene_view / card_generate / card_share の 3 イベントだけ（パラメータなし）。
const track = (name) => window.gtag?.("event", name);
const $ = (id) => document.getElementById(id);

const list = $("card-list");
const preview = $("card-preview");
const canvas = $("card-canvas");
const status = $("card-status");
let current = null;

function drawCard(item, { SERIF, wrapText }) {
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
  wrapText(g, `「${item.phrase}」`, 1000, 2).forEach((l, i) => g.fillText(l, 600, 210 + i * 72));
  g.fillStyle = "#3a352c";
  g.font = `400 30px ${SERIF}`;
  wrapText(g, `込められがちな気持ち：${item.honne}`, 1000, 2).forEach((l, i) => g.fillText(l, 600, 400 + i * 44));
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
  const shareLib = await import("/share-image.js");
  current = { scene: list.dataset.scene, phrase: section.dataset.phrase, honne: section.dataset.honne };
  drawCard(current, shareLib);
  track("card_generate");
  status.textContent = "";
  preview.hidden = false;
  preview.scrollIntoView({ block: "start" });
}

async function share() {
  if (!current) return;
  const { shareCanvas } = await import("/share-image.js");
  const shared = await shareCanvas(canvas, "ikezu-card.png", `京都弁フレーズカード：「${current.phrase}」`, status, location.href);
  if (shared) track("card_share");
}

track("card_scene_view");
list.addEventListener("click", (e) => {
  const btn = e.target.closest(".card-make");
  if (btn) make(btn.closest(".card-item"));
});
$("card-share").addEventListener("click", share);
