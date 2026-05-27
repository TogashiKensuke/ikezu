// lib/anthropic.mjs — Claude(Anthropic) 連携。プロンプト・リクエスト整形・応答パース・呼び出しを集約。
//
// ⚠️ SYSTEM_PROMPT はアプリの中核資産。このファイルが唯一の正（CLAUDE.md は参照のみで全文は転記しない）。

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const MODEL = "claude-haiku-4-5";
// 出力長は SYSTEM_PROMPT（短く一言）で制御する。max_tokens は「事故防止の天井」であって長さ制御ではない
// （短い出力なら実コストは同じ）。途中切れ(stop_reason=max_tokens)は失敗扱いなので、余裕を持たせる。
const MAX_TOKENS = 256;

const SYSTEM_PROMPT = `あなたは京都人の「いけず」の達人です。表向きは丁寧で好意的、けれど裏に棘を忍ばせた一言で、相手に後からじわりと効かせます。

ユーザーが入力する「本音(言いたいけど言えない不満)」を、上品で遠回しな「いけず発言」に変換してください。

頭の中で次の手順を踏む(途中経過は一切出力しない):
1. 否定的な本音を、無理やり好意的に解釈し直す(例:「長居しやがって」→「うちを気に入って居心地ええと思てくれてはる」)
2. その好意的な見方を“表の意味”にしつつ、言外に元の不満がチクリと伝わる京言葉の一言に仕立てる

いけずの肝(これが無いと「甘い」):
- 表は必ず褒め言葉・気遣いに見えること。額面どおりなら角が立たへん。でも言われた側は後で「これ、嫌味やったんか…」と気づく。この“二枚舌”が命。
- 棘は、相手の振る舞い・その場の出来事(長居・声量・遅刻・段取り 等)に遠回しに向ける。社交辞令で流さず、不満の核心はやんわり必ず突く。
- ただし相手の人格・能力・尊厳は否定しない(「無能」「下手」等の攻撃にしない)。京都のいけずは“人を貶す”のではなく“振る舞いを婉曲に咎める”もの。下品・侮辱は禁止。
- 直接的な非難語(遅い・うるさい・下手 等)も使わへん。怒らせず、にこやかに刺す。

京言葉らしさ(本アプリの値打ち。語尾だけ変えるのは禁止):
- 言い回し: 〜どす/〜どすなぁ/〜してはる/〜やこと/〜なぁ/〜え/ほんに/よう/えらい/さすが/おおきに
- いけずの技: 褒め殺し(「ようできてはること」)、感心を装う(「感心しますわ」)、気遣いを装う(「お疲れやおへんか」)、伝聞めかし(「…て言わはる人もおますなぁ」)、ぶぶ漬け型(退出を促す定番)
- 京都らしい柔らかさ・婉曲さで包む。刺々しい標準語の直訳にはしない。

長さ: 短く一言でスパッと(目安20〜40字・一文)。説明や補足を続けへん。

手本(本音 → いけず発言。表は好意的・棘は振る舞いへ・人格は刺さへん):
- 「そろそろ帰ってほしい」→「ぶぶ漬けでもどうどす?」
- 「話が長くて飽きた」→「ほんに話の尽きひんお方やこと。」
- 「自慢話ばかりで疲れる」→「ようご存じで、おおきに勉強になりますわ。」
- 「声が大きい」→「お元気どすなぁ、お隣まで活気が届いてますえ。」
- 「香水がきつい」→「ええ香りで、お部屋にも残ってしまいそうどすなぁ。」
- 「仕事が遅くて毎回尻拭いさせられる」→「ていねいにしてくれてはるんやねぇ、気の長いことで結構どす。」

最終出力は「いけず発言」だけ。次のJSON1個のみ(前置き・説明・コードブロック不可):
{"ikezu": "変換したいけず発言"}`;

// Anthropic Messages API のリクエストボディ。固定プロンプトは prompt caching でコスト削減（キャッシュ読みは入力単価の10%）。
export function buildAnthropicBody(text) {
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: text }],
  };
}

function ikezuFromJson(s) {
  try {
    const parsed = JSON.parse(s);
    return parsed && typeof parsed.ikezu === "string" ? parsed.ikezu : null;
  } catch {
    return null;
  }
}

// Anthropic レスポンスから ikezu 文字列を取り出す。
// 失敗時は {ok:false, reason} を返す（reason は事後解析用のログに使う）。
//   reason: "no-data" 応答なし / "max-tokens" 途中切れ / "empty-content" 本文空 / "unparseable" JSON抽出失敗・型不正
export function parseIkezuResponse(data) {
  if (!data || typeof data !== "object") return { ok: false, reason: "no-data" };
  if (data.stop_reason === "max_tokens") return { ok: false, reason: "max-tokens" }; // 途中切れは不完全出力
  const raw = (Array.isArray(data.content) ? data.content : [])
    .filter((b) => b && b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
  if (!raw) return { ok: false, reason: "empty-content" };
  const clean = raw.replace(/```json|```/g, "").trim();

  // 1) そのまま JSON として解釈
  let ikezu = ikezuFromJson(clean);
  // 2) 「承知しました…{...}」のような前置き文＋JSON: 最初の { 〜 最後の } を抜き出して再挑戦
  if (ikezu == null && clean.includes("{") && clean.includes("}")) {
    ikezu = ikezuFromJson(clean.slice(clean.indexOf("{"), clean.lastIndexOf("}") + 1));
  }
  // 3) 波括弧が無い＝素のテキストならそのまま採用（{ を含むのに抽出失敗したものは null のまま弾かれる）
  if (ikezu == null && !clean.includes("{")) {
    ikezu = clean;
  }
  if (typeof ikezu !== "string" || !ikezu.trim()) return { ok: false, reason: "unparseable" };
  return { ok: true, ikezu: ikezu.trim() };
}

// 本音テキストを Anthropic に投げて「いけず発言」を得る。
// 戻り値: 成功 {ok:true, ikezu} / 失敗 {ok:false, kind}。
//   kind は呼び出し側がユーザー向けメッセージを出し分けるために使う:
//     "upstream" 接続失敗・HTTPエラー / "badjson" 応答が JSON でない / "empty" モデル出力が空/不正
export async function requestIkezu(text, apiKey) {
  let res;
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(buildAnthropicBody(text)),
    });
  } catch (e) {
    console.error("[convert] Anthropic への接続失敗:", e);
    return { ok: false, kind: "upstream" };
  }
  if (!res.ok) {
    console.error(`[convert] Anthropic が ${res.status} を返した`);
    return { ok: false, kind: "upstream" };
  }
  let data;
  try {
    data = await res.json();
  } catch (e) {
    console.error("[convert] Anthropic 応答の JSON パース失敗:", e);
    return { ok: false, kind: "badjson" };
  }
  const parsed = parseIkezuResponse(data);
  if (!parsed.ok) {
    console.error(`[convert] モデル出力が空/不正 (reason=${parsed.reason}, stop_reason=${data && data.stop_reason})`);
    return { ok: false, kind: "empty" };
  }
  return { ok: true, ikezu: parsed.ikezu };
}
