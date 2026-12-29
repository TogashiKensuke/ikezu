// いけず変換所 — 変換画面の挙動（素の JS・ビルドを通さずそのまま配信）。トップ（index.njk）だけが読み込む。
// 広告は ads.js、GA の基本タグと同意の既定値は ga.js の担当。

// Cloudflare Turnstile（bot 対策）。本番 sitekey に差し替え＋関数側に TURNSTILE_SECRET を設定。
// ※ 両方そろって初めて有効。片方だけだと正規ユーザーが弾かれる。空なら Turnstile 無効（開発状態）。
const TURNSTILE_SITEKEY = "0x4AAAAAADXBX8lG3dzLOLlg"; // 本番 sitekey（公開可・ikezu.gatowostudio.com）

import {
  convertErrorMessage,
  isAiFailedResponse,
  isDailyCapResponse,
  isTurnstileRejectedResponse,
  isUnavailableResponse,
} from "/convert-error.mjs";
import { PRESETS, presetAnswer } from "/presets.mjs";
import { loadCardFonts, shareResultCard } from "/result-card.mjs";
import { IMAGE_ERROR, SITE_URL } from "/share-image.js";

const $ = (id) => document.getElementById(id);

// ── 入力文字数カウンター（50字上限を視覚化）────────────────────
// 上限は index.njk の <textarea maxlength> が唯一の正。ここはそれを読むだけ（二重管理しない）。
function updateCount() {
  const el = $("input");
  $("count").textContent = el.value.length;
  $("counter").classList.toggle("at-limit", el.value.length >= el.maxLength);
}
$("max").textContent = $("input").maxLength; // 上限は不変。表示の正は maxlength（初期化時に 1 回だけ反映）
$("input").addEventListener("input", updateCount);

// ── ?q= で本音をプリフィル（コンテンツページからの「変換してみる」導線・issue #11）──
// q は base.njk の <head> 先頭（全ページ共通）で URL から外され、window.IKEZU_PREFILL に退避されている（GA/広告に載せないため）。
// 入力欄に入れるだけで自動変換はしない（API コストと Turnstile のため、押すのはユーザー）。
// maxlength（UTF-16 単位）以内に収めつつ、絵文字などのサロゲートペアを途中で切らない。
function truncateChars(text, maxUnits) {
  let out = "";
  for (const ch of text) {
    if (out.length + ch.length > maxUnits) break;
    out += ch;
  }
  return out;
}
if (typeof window.IKEZU_PREFILL === "string") {
  $("input").value = truncateChars(window.IKEZU_PREFILL.trim(), $("input").maxLength);
}

// カウンターの初回描画（プリフィル分を数えるため、プリフィルの後に呼ぶ）
updateCount();

// ── Cloudflare Turnstile ────────────────────────────────────────
// 空のままだとウィジェットは出ず、トークンも送らない（＝Turnstile 無効・初期/開発状態）。
let cfWidgetId = null;
// 部品の読み込み・表示・確認が失敗したか。読み込み中や確認中（待てば使える）は false。確認が通るか、部品をやり直すと false に戻る（部品が無ければ true のまま）
let turnstileFailed = false;
const markTurnstileFailed = () => { turnstileFailed = true; }; // 値を返さない（true を返すと、Turnstile が警告を出さなくなる）
if (TURNSTILE_SITEKEY) {
  window.onTurnstileLoad = () => {
    try {
      cfWidgetId = window.turnstile.render("#cf", {
        sitekey: TURNSTILE_SITEKEY,
        // 通常は非表示・裏で検証。チャレンジに操作が要る時だけウィジェット表示（毎回の「くるくる」を抑える）
        appearance: "interaction-only",
        callback: () => { turnstileFailed = false; },
        "error-callback": markTurnstileFailed,
        "unsupported-callback": markTurnstileFailed,
      }) ?? null;
      if (cfWidgetId === null) markTurnstileFailed(); // 例外を投げずに ID を返さないこともある
    } catch (e) {
      markTurnstileFailed();
      throw e;
    }
  };
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileLoad";
  s.async = true;
  s.defer = true;
  s.onerror = markTurnstileFailed;
  s.onload = () => { if (!window.turnstile) markTurnstileFailed(); }; // 広告ブロックが空のファイルに差し替えると、読み込みは成功扱いになる
  document.head.appendChild(s);
}
// 部品が無い（cfWidgetId が null の）まま Turnstile を呼ぶと例外になるので、次の 2 つを通して使う
function getTurnstileToken() {
  return cfWidgetId === null ? undefined : window.turnstile.getResponse(cfWidgetId);
}
function resetTurnstile() {
  if (cfWidgetId === null) return;
  turnstileFailed = false;
  window.turnstile.reset(cfWidgetId);
}

// ── プリセット例文（タップで即変換）────────────────────────────
const presetBox = $("presets");
PRESETS.forEach(({ honne }) => {
  const b = document.createElement("button");
  b.className = "chip";
  b.textContent = honne;
  b.onclick = () => { $("input").value = honne; updateCount(); convert(); };
  presetBox.appendChild(b);
});

// ── 変換（例文は API なし、それ以外は 1 入力 = 1 API コール）────────────────────────────────
let busy = false;
let lastHonne = ""; // 直近に変換した本音（シェア文・リンク付きコピー・シェア画像に対比で載せる）
function clearOutput() {
  $("err").textContent = "";
  $("result").classList.remove("show");
  $("capnotice").hidden = true;
  $("sharestatus").textContent = "";
  $("copylink").hidden = true;
}
// ── 出したものが画面の外なら、見える位置まで動かす（issue #77）──
// quiz.js・card.js の scrollIntoView を使わないのは、見えているかを見る範囲と画面に入れる範囲が違い、エラー文と案内を一緒に扱うため
const REVEAL_MARGIN = 12; // 画面の端との間に空ける余白（px）
// ページの先頭からの位置。結果は出るときに下から浮き上がる（styles.css の rise）ので、その動きに左右されない offsetTop で測る
function pageTopOf(el) {
  let top = 0;
  for (let node = el; node; node = node.offsetParent) top += node.offsetTop;
  return top;
}
const pageRange = (elements) => ({
  top: Math.min(...elements.map(pageTopOf)),
  bottom: Math.max(...elements.map((el) => pageTopOf(el) + el.offsetHeight)),
});
// いま実際に見えている範囲。拡大中やキーボードの表示中は、scrollY とずれることがある
function visibleRange() {
  const { pageTop: top, height } = window.visualViewport ?? { pageTop: window.scrollY, height: window.innerHeight };
  return { top, bottom: top + height, height };
}
// essential が全部見えていれば動かさない。見えていなければ shown を画面に入れる
function reveal(shown, essential = shown) {
  // 要素を先に測る。画面より上に出たときは、測った時点で Firefox が scrollY をずらすことがあり、その後の位置を読む必要があるため
  const needed = pageRange(essential);
  const view = visibleRange();
  const isBelow = needed.bottom > view.bottom;
  if (needed.top >= view.top && !isBelow) return;
  const { top, bottom } = pageRange(shown);
  const alignTop = top - REVEAL_MARGIN;
  const alignBottom = bottom + REVEAL_MARGIN - view.height;
  const target = isBelow ? Math.min(alignTop, alignBottom) : alignTop; // 入りきらないときは alignTop のほうが小さい
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // 見えている範囲を動かしたい分だけ scrollY を動かす（scrollY が拡大などのずれを含むかはブラウザで違いうるので、差で決める）
  window.scrollTo({ top: window.scrollY + target - view.top, behavior: reduceMotion ? "instant" : "smooth" });
}
function showResult(honne, ikezu) {
  $("ikezu").textContent = ikezu;
  lastHonne = honne; // この本音から生まれた結果、として記録
  $("result").classList.add("show");
  reveal([$("result")], [$("ikezu")]); // 一言が見えていれば、下のボタンが画面の外でも動かさない
  loadCardFonts(honne, ikezu); // 画像シェアの準備（待たない）
}
// 変換できないとき（上限到達・停止中・人の確認の失敗）の、変換を使わないページへの案内。上限到達の文は、上限のときだけ添える
function showNoConvertNotice({ capReached }) {
  $("capreached").hidden = !capReached;
  $("capnotice").hidden = false;
}
async function convert() {
  const text = $("input").value.trim();
  if (!text || busy) return;

  // プリセットの本音は API を呼ばず、用意済みの答えを出す
  const prepared = presetAnswer(text, $("ikezu").textContent);
  if (prepared) {
    clearOutput();
    showResult(text, prepared);
    trackEvent("convert_preset"); // 日次上限の監視に使う convert とは分けて数える
    return;
  }

  // Turnstile 有効時はトークンを取得。interaction-only では可視チェックが無いので、
  // まだ取れていなければ画面で知らせる。
  let turnstileToken;
  if (TURNSTILE_SITEKEY) {
    turnstileToken = getTurnstileToken();
    if (!turnstileToken) {
      // 確認中はやり直さない。押すたびに最初からになり、終わりにくくなる（issue #81）。期限切れは部品が自分でやり直す
      if (turnstileFailed) {
        resetTurnstile();
        // やり直しても直らないこともある（部品を読み込めないときなど）ので、次にすることと、変換を使わないページを案内する（計測は回数のみ）
        $("err").textContent = "人の確認がうまくいきまへん。ページを読み込み直すか、広告ブロックを切って試しておくれやす。";
        showNoConvertNotice({ capReached: false });
        reveal([$("err"), $("capnotice")]);
        trackEvent("convert_turnstile_failed");
      } else {
        // 前に出した案内（capnotice）は、あえて残す
        $("err").textContent = "確認中どす。もういっぺん押しておくれやす。";
        reveal([$("err")]);
      }
      return;
    }
  }

  busy = true;
  $("btn").disabled = true; $("btn").textContent = "ただいま思案中どす…";
  clearOutput();
  let received = false;
  let data = null;
  try {
    const res = await fetch("/api/convert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, turnstileToken }),
    });
    // res.json() だと、受信中の回線切れと「JSON でない応答」を見分けられないので 2 段に分ける
    const body = await res.text();
    received = true;
    data = JSON.parse(body);
    if (isDailyCapResponse(res.status, data)) {
      // 日次上限到達: エラー文ではなく、API を使わない既存ページへの案内を出す（計測は回数のみ）
      showNoConvertNotice({ capReached: true });
      reveal([$("capnotice")]);
      trackEvent("convert_daily_cap");
      return;
    }
    if (isUnavailableResponse(res.status, data)) {
      // 障害などで停止中: ここでは案内だけを出す。「準備中」の文を出して画面を動かすのは下の catch なので return しない（計測は回数のみ）
      showNoConvertNotice({ capReached: false });
      trackEvent("convert_unavailable");
    }
    // 画面は通常のエラー文のまま、理由ごとに数える（計測は回数のみ）
    if (isTurnstileRejectedResponse(res.status, data)) trackEvent("convert_turnstile_rejected");
    if (isAiFailedResponse(res.status, data)) trackEvent("convert_ai_failed");
    if (!res.ok || !data?.ikezu) throw new Error(`変換結果が無い応答（HTTP ${res.status}）`);
    showResult(text, data.ikezu);
    trackEvent("convert"); // 変換成功（回数のみ・本音テキストは送らない）
  } catch (e) {
    console.error("[convert]", e); // 画面には出さないので、原因はここに残す
    $("err").textContent = convertErrorMessage({ received, data });
    reveal($("capnotice").hidden ? [$("err")] : [$("err"), $("capnotice")]); // 停止中は案内も一緒に出ている
  } finally {
    // Turnstile トークンは使い捨て。次の変換に備えてリセット
    resetTurnstile();
    busy = false; $("btn").disabled = false; $("btn").textContent = "いけずに変換する";
  }
}
$("btn").onclick = convert;

// ── 結果のコピー / X シェア（バズ動線）──────────────────────────
// コピーは結果のいけず発言だけ（パンチラインを手早く）。
$("copy").onclick = () => {
  if (!$("ikezu").textContent) return;
  navigator.clipboard?.writeText($("ikezu").textContent);
  $("copylink").hidden = false;
  trackEvent("copy_ikezu");
};
// シェアとリンク付きコピーは「本音→いけず」の対比＋サイト URL を載せる（対比が無いと意味が伝わらないため）。
const shareText = (honne, ikezu) => "本音：" + honne + "\nいけず：" + ikezu + "\n\n#いけず変換所";
// 「コピー」を押した後にだけ出る（issue #60）。URL の目印は、貼られたリンクからの訪問を GA4 で数えるため。
const COPY_LINK_URL = SITE_URL + "/?utm_source=copy";
$("copylink").onclick = () => {
  navigator.clipboard?.writeText(shareText(lastHonne, $("ikezu").textContent) + "\n" + COPY_LINK_URL);
  trackEvent("copy_with_link");
};
$("share").onclick = () => {
  const ikezu = $("ikezu").textContent;
  if (!ikezu) return;
  window.open(
    "https://twitter.com/intent/tweet?text=" + encodeURIComponent(shareText(lastHonne, ikezu)) + "&url=" + encodeURIComponent(SITE_URL),
    "_blank",
    "noopener",
  );
  trackEvent("share");
};
// 本音→いけずの対比を画像にして共有する（共有できない環境では保存）。計測は共有・保存できた回数だけ。
$("shareimage").onclick = async () => {
  const ikezu = $("ikezu").textContent;
  if (!ikezu) return;
  const button = $("shareimage");
  button.disabled = true; // 共有画面を開いている間の二度押しで、保存に回ってしまうのを防ぐ
  $("sharestatus").textContent = "";
  try {
    if (await shareResultCard(lastHonne, ikezu, $("sharestatus"))) trackEvent("share_image");
  } catch {
    $("sharestatus").textContent = IMAGE_ERROR;
  } finally {
    button.disabled = false;
  }
};

// ── 回遊導線（例文集・一覧へのリンク）のクリック計測（issue #26）────────
// index.njk の data-kaiyu の値 → GA4 のイベント名。置き場所（結果カード／変換の例）は区別しない。
// ここに無い値のリンクは数えない（イベント名を増やすときはここに足す）。
const KAIYU_EVENTS = { reibun: "kaiyu_reibun", jiten: "kaiyu_jiten" };
document.querySelectorAll("[data-kaiyu]").forEach((a) => {
  const name = KAIYU_EVENTS[a.dataset.kaiyu];
  if (name) a.addEventListener("click", () => trackEvent(name));
});

// ── Google Analytics 4 — イベント計測 ───────────────────────────
// 基本タグ（gtag.js）と Consent Mode v2 は web/public/ga.js（各ページの <head>）で読み込む。ここでは ikezu
// 固有のイベント（変換とその失敗/コピー/シェア/回遊リンクの回数）だけを送る。測定ID 未設定時も gtag は定義済みで、イベントは
// dataLayer に積まれるが送信側（gtag.js）が無いので破棄される（無害）。
// ⚠️ 本音テキストは送らない（プライバシーポリシーの「入力された本音テキストは送信していません」と整合させる）。
function trackEvent(name) {
  window.gtag?.("event", name);
}
