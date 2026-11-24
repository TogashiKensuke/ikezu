// いけず変換所 — AdSense の手動ユニット（素の JS・ビルドを通さずそのまま配信）。
// 読み込むのは front matter に `ads: true` を持つページだけ（base.njk が末尾で読む）。
// ページ側は差し込み先を <div class="ad-zone" data-ad-unit="（下の UNITS のキー）"></div> で置くだけ。
//
// 方針（ADR-0003）:
//   - 手動ユニットのみ。自動広告（Vignette/アンカー）は見送り（AdSense はサブドメイン限定で ON にできず本家を巻き込む）。
//   - 各枠は「広告」ラベル＋区切り線＋余白でコンテンツと分離する（誤クリック対策）。
//   - ⚠️ 結果を広告で覆って閉じさせる作り、クリックを促す文言、ボタンと紛らわしい配置はしない（同一 pub ID の本家まで巻き込む）。
//   - ⚠️ 中身の無いページ（404 など）には広告を置かない。
//   - 同意管理は Google 認定 CMP（AdSense「プライバシーとメッセージ」）に委譲。同意の既定値は ga.js が設定する。

const ADSENSE_CLIENT = "ca-pub-3511287061760981";
const ADSENSE_ENABLED = true; // false にすると全ページで広告を出さない

// 手動ユニット（スロット ID は公開可）。slot が空のユニットは出さない。
// ユニットは ikezu 専用に作る（AdSense の広告ユニット別レポートで ikezu 単体の数字を見るため・issue #17）。
// attrs / style は AdSense の公式スニペットにある <ins> の属性・スタイルをそのまま写す。
// キーの一覧は tests/site.test.mjs がこのファイルを文字列として読み、ページ側の data-ad-unit と突き合わせる。
// ⚠️ そのため書式を保つこと：キーは 2 スペース字下げの `キー: {`、閉じの `};` は行頭。
const ADSENSE_UNITS = {
  // 変換結果の直下のディスプレイ（トップのみ・AdSense: ikezu-result）
  result: {
    slot: "2492157349",
    attrs: { "data-ad-format": "auto", "data-full-width-responsive": "true" },
  },
  // 本文途中の記事内広告（AdSense: ikezu-article）
  article: {
    slot: "3972370643",
    attrs: { "data-ad-layout": "in-article", "data-ad-format": "fluid" },
    style: "text-align:center;",
  },
  // ページ末尾のマルチプレックス
  multiplex: {
    slot: "",
    attrs: { "data-ad-format": "autorelaxed" },
  },
};

function loadAdSense() {
  if (!ADSENSE_ENABLED) return;
  const loader = document.createElement("script");
  loader.async = true;
  loader.crossOrigin = "anonymous";
  loader.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + ADSENSE_CLIENT;
  document.head.appendChild(loader);
  document.querySelectorAll(".ad-zone[data-ad-unit]").forEach(insertAdUnit);
}

function insertAdUnit(zone) {
  const unit = ADSENSE_UNITS[zone.dataset.adUnit];
  if (!unit || !unit.slot) return;
  const label = document.createElement("div");
  label.className = "ad-label";
  label.textContent = "広告";
  const ins = document.createElement("ins");
  ins.className = "adsbygoogle";
  ins.style.cssText = "display:block;" + (unit.style || "");
  ins.setAttribute("data-ad-client", ADSENSE_CLIENT);
  ins.setAttribute("data-ad-slot", unit.slot);
  Object.entries(unit.attrs).forEach(([k, v]) => ins.setAttribute(k, v));
  zone.appendChild(label);
  zone.appendChild(ins);
  (window.adsbygoogle = window.adsbygoogle || []).push({});
}

loadAdSense();
