// 同意の既定値（Consent Mode v2）＋ Google Analytics 4（GA4）の基本タグ。base.njk が全ページの <head> で同期読み込みする。
// ⚠️ consent default は GA だけでなく AdSense（ad_storage 等）にも効く。GA をやめる時も、この同意の既定値は残すこと。
// ⚠️ ここが GA_ID の唯一の置き場（二重管理を避ける＝CLAUDE.md 方針）。
//
// EEA/英国/スイスは同意取得まで計測・Cookie を抑制（下記 region で default 'denied'）。それ以外の地域（日本含む）は
// default 'granted'＝同意なしで計測する。EEA の同意後に計測へ切り替えるには、AdSense の Google 認定 CMP が
// gtag に対して consent を update する必要がある。⚠️ この update の連携は CMP 側設定に依存するため、
// 公開前に「同意後に EEA で計測されるか」を実機確認すること（docs/deploy.md §5）。
window.dataLayer = window.dataLayer || [];
function gtag() { dataLayer.push(arguments); }
gtag("consent", "default", {
  ad_storage: "denied",
  ad_user_data: "denied",
  ad_personalization: "denied",
  analytics_storage: "denied",
  // EEA(EU27 + IS/LI/NO) + 英国(GB) + スイス(CH)。全世界 denied にしないのは、日本向けの計測を
  // 同意フリクションなしで取るため（主対象は日本）。EEA の法域だけ同意ゲートをかける意図的な選択。
  region: ["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE","IS","LI","NO","GB","CH"],
  // default 設定後、CMP の update を待つ最大時間。500ms 超で来た update は以降の hit に適用され、
  // 待機中の初回 ping は default('denied') で飛び得る（EEA の初回計測がやや欠ける既知の劣化・許容）。
  wait_for_update: 500,
});

// 公開前に ikezu 専用プロパティの測定ID(G-…)へ差し替える。既定プレースホルダのままなら GA を起動しない
// （プレースホルダとの完全一致で判定＝実IDに 'XXXX' が紛れても誤判定しない）。
var GA_ID = "G-9WQ4QLGXMX"; // ikezu 専用 GA4 プロパティの測定ID（公開可）。差し替えはこの1箇所のみ
if (GA_ID !== "G-XXXXXXXXXX") {
  var s = document.createElement("script");
  s.async = true;
  s.src = "https://www.googletagmanager.com/gtag/js?id=" + GA_ID;
  document.head.appendChild(s);
  gtag("js", new Date());
  // ?q=（本音のプリフィル）は base.njk が全ページ共通で、このファイルより前に URL から外している（GA に本音を送らないため）。
  gtag("config", GA_ID);
}
