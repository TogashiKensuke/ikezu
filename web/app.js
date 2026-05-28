// いけず変換所 — フロント挙動（素の JS・ビルド不要）。index.html の末尾から読み込む。

// ╔══════════════════════════════════════════════════════════════╗
// ║ ★ 公開前に差し替える設定（現在はダミー値）                    ║
// ║   詳細・投入手順は docs/deploy.md と docs/decisions/0002 を参照 ║
// ╚══════════════════════════════════════════════════════════════╝
// Cloudflare Turnstile（bot 対策）。本番 sitekey に差し替え＋関数側に TURNSTILE_SECRET を設定。
// ※ 両方そろって初めて有効。片方だけだと正規ユーザーが弾かれる。空なら Turnstile 無効（開発状態）。
const TURNSTILE_SITEKEY = "0x4AAAAAADXBX8lG3dzLOLlg"; // 本番 sitekey（公開可・ikezu.gatowostudio.com）
// AdSense（A+B 構成）。同意管理は Google 認定 CMP（AdSense「プライバシーとメッセージ」）に委譲。
const ADSENSE_CLIENT = "ca-pub-3511287061760981";
const ADSENSE_ENABLED = true;      // 本番公開（AdSense ローダー＋結果直下の手動ユニットを読み込む）
const ADSENSE_SLOT = "2492157349"; // 結果直下の手動ディスプレイユニット（公開可）
// ※ Google Analytics の基本タグ・測定ID（G-…）は web/ga.js（各ページの <head> で読み込む）にある。
//    ここ app.js では下の trackEvent でイベントだけ送る。

const $ = (id) => document.getElementById(id);

// ── 入力文字数カウンター（50字上限を視覚化）────────────────────
// 上限は index.html の <textarea maxlength> が唯一の正。ここはそれを読むだけ（二重管理しない）。
function updateCount() {
  const el = $("input");
  $("count").textContent = el.value.length;
  $("counter").classList.toggle("at-limit", el.value.length >= el.maxLength);
}
$("max").textContent = $("input").maxLength; // 上限は不変。表示の正は maxlength（初期化時に 1 回だけ反映）
$("input").addEventListener("input", updateCount);
updateCount();

// ── Cloudflare Turnstile ────────────────────────────────────────
// 空のままだとウィジェットは出ず、トークンも送らない（＝Turnstile 無効・初期/開発状態）。
let cfWidgetId = null;
if (TURNSTILE_SITEKEY) {
  window.onTurnstileLoad = () => {
    cfWidgetId = window.turnstile.render("#cf", {
      sitekey: TURNSTILE_SITEKEY,
      // 通常は非表示・裏で検証。チャレンジに操作が要る時だけウィジェット表示（毎回の「くるくる」を抑える）
      appearance: "interaction-only",
    });
  };
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
  s.async = true;
  s.defer = true;
  document.head.appendChild(s);
}

// ── プリセット例文（タップで即変換）────────────────────────────
const PRESETS = [
  "それ前にも言いましたよね？", "確認してくださいと言ったはずですが",
  "今その話する必要ある？", "仕事が遅くて毎回こっちが尻拭いしてる", "あなたは口だけですね",
];
const presetBox = $("presets");
PRESETS.forEach((p) => {
  const b = document.createElement("button");
  b.className = "chip";
  b.textContent = p;
  b.onclick = () => { $("input").value = p; updateCount(); convert(); };
  presetBox.appendChild(b);
});

// ── 変換（1 入力 = 1 API コール）────────────────────────────────
let busy = false;
let lastHonne = ""; // 直近に変換した本音（シェア文に対比で載せる）
async function convert() {
  const text = $("input").value.trim();
  if (!text || busy) return;

  // Turnstile 有効時はトークンを取得。interaction-only では可視チェックが無いので、
  // 未取得/期限切れ時は裏で再チャレンジを仕込み「もう一度」を促す。
  let turnstileToken;
  if (TURNSTILE_SITEKEY) {
    turnstileToken = window.turnstile?.getResponse(cfWidgetId);
    if (!turnstileToken) {
      window.turnstile?.reset(cfWidgetId);
      $("err").textContent = "確認中どす。もういっぺん押しておくれやす。";
      return;
    }
  }

  busy = true;
  $("btn").disabled = true; $("btn").textContent = "ただいま思案中どす…";
  $("err").textContent = ""; $("result").classList.remove("show");
  try {
    const res = await fetch("/api/convert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, turnstileToken }),
    });
    const data = await res.json();
    if (!res.ok || !data.ikezu) throw new Error(data.error || "失敗");
    $("ikezu").textContent = data.ikezu;
    lastHonne = text; // この本音から生まれた結果、として記録
    $("result").classList.add("show");
    trackEvent("convert"); // 変換成功（回数のみ・本音テキストは送らない）
  } catch (e) {
    $("err").textContent = (e && e.message) ? e.message : "変換に失敗しましたわ。もういっぺん試しておくれやす。";
  } finally {
    // Turnstile トークンは使い捨て。次の変換に備えてリセット
    if (TURNSTILE_SITEKEY) window.turnstile?.reset(cfWidgetId);
    busy = false; $("btn").disabled = false; $("btn").textContent = "いけずに変換する";
  }
}
$("btn").onclick = convert;

// ── 結果のコピー / X シェア（バズ動線）──────────────────────────
// コピーは結果のいけず発言だけ（パンチラインを手早く）。
$("copy").onclick = () => {
  if (!$("ikezu").textContent) return;
  navigator.clipboard?.writeText($("ikezu").textContent);
  trackEvent("copy_ikezu");
};
// シェアは「本音→いけず」の対比＋サイト URL を載せる（対比が無いと意味が伝わらないため）。
$("share").onclick = () => {
  const ikezu = $("ikezu").textContent;
  if (!ikezu) return;
  const text = "本音：" + lastHonne + "\nいけず：" + ikezu + "\n\n#いけず変換所";
  const url = "https://ikezu.gatowostudio.com";
  window.open(
    "https://twitter.com/intent/tweet?text=" + encodeURIComponent(text) + "&url=" + encodeURIComponent(url),
    "_blank",
    "noopener",
  );
  trackEvent("share");
};

// ── Google Analytics 4 — イベント計測 ───────────────────────────
// 基本タグ（gtag.js）と Consent Mode v2 は web/ga.js（各ページの <head>）で読み込む。ここでは ikezu
// 固有のイベント（変換/コピー/シェアの回数）だけを送る。測定ID 未設定時も gtag は定義済みで、イベントは
// dataLayer に積まれるが送信側（gtag.js）が無いので破棄される（無害）。
// ⚠️ 本音テキストは送らない（プライバシーポリシーの「保存しない・記録しない」と整合させる）。
function trackEvent(name) {
  window.gtag?.("event", name);
}

// ── AdSense ──────────────────────────────────────────
//   B: 結果直下の手動ディスプレイ広告 … #ad-zone に余白＋「広告」ラベル＋区切り線で分離（誤クリック対策）
//   A: 自動広告 Vignette/アンカーは「見送り」。現行 AdSense はサブドメイン限定スコープが不可
//      （2023-03 にサブドメイン管理を廃止しルートへ集約）→ 本家を巻き込むため不採用。詳細 ADR-0003 追記。
// ⚠️ 変換結果を広告で覆って閉じさせる作りは AdSense 規約違反（ポップアップ／強制インタラクション）。やらない。
function loadAdSense() {
  if (!ADSENSE_ENABLED) return;
  const loader = document.createElement("script");
  loader.async = true;
  loader.crossOrigin = "anonymous";
  loader.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + ADSENSE_CLIENT;
  document.head.appendChild(loader);
  // 以下は結果直下の手動ユニット（B）。自動広告（A）は見送り（ADR-0003 追記）。
  if (ADSENSE_SLOT) {
    const zone = $("ad-zone");
    const label = document.createElement("div"); // 結果と広告を視覚的に分離（誤クリック対策）
    label.textContent = "広告";
    label.style.cssText = "font-size:11px; color:#8a8170; letter-spacing:2px; border-top:1px solid rgba(22,50,79,.15); padding-top:14px; margin-bottom:6px;";
    const ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.style.display = "block";
    ins.setAttribute("data-ad-client", ADSENSE_CLIENT);
    ins.setAttribute("data-ad-slot", ADSENSE_SLOT);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", "true");
    zone.appendChild(label);
    zone.appendChild(ins);
    (window.adsbygoogle = window.adsbygoogle || []).push({});
  }
}
loadAdSense();
