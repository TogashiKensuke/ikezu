// 生成サイトの不変条件テスト（issue #12・ADR-0004）。Eleventy をメモリ上で実行し、dist/ には書き出さない。
// レイアウトやページを変えたときに、SEO・プライバシー・広告配置の約束を壊していないかを確かめる。
// Netlify のビルドもこのテストが通らないとデプロイしない（netlify.toml）。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Eleventy from "@11ty/eleventy";
import { isoDate } from "../eleventy.config.mjs";
import locales from "../web/_data/locales.mjs";

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const readJson = async (rel) => JSON.parse(await readFile(root(rel), "utf8"));
const site = await readJson("web/_data/site.json");

let pages; // { url, content }[]
const page = (url) => pages.find((p) => p.url === url);
const htmlPages = () => pages.filter((p) => p.url.endsWith("/") || p.url.endsWith(".html"));
const isNoindex = (html) => html.includes('<meta name="robots" content="noindex" />');
const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, "");
const attr = (html, re) => html.match(re)?.[1];
const langOf = (html) => attr(html, /<html lang="([^"]*)">/);
// コンテンツページ＝トップ・プライバシーポリシー以外のインデックス対象ページ（辞典・例文・コラム）
const contentPages = () => htmlPages().filter((p) => !isNoindex(p.content) && !["/", "/privacy.html"].includes(p.url));
// フレーズカードのシーン別ページ（/card/<scene>/）。上限の数え方だけ別扱い（ADR-0004）。ほかの検査は通常のコンテンツページと同じ
const isCardScene = (p) => /^\/card\/[^/]+\/$/.test(p.url);
// ページ専用データ（*.11tydata.json）の項目に、必須の値がすべて入っているか
const readPageData = (name) => readJson(`web/${name}.11tydata.json`);
function assertFilled(items, keys, label) {
  assert.ok(Array.isArray(items) && items.length > 0, `${label} が空`);
  for (const item of items) {
    for (const key of keys) assert.ok(item[key], `${label} ${item.id ?? item.honne ?? "?"} の ${key} が空`);
  }
}

const JSON_LD = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/;
const decodeEntities = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

// html が 1 個の <div> で始まり、その div の閉じタグで終わっているか（途中で深さ 0 に戻らない）
function cardClosesAtEnd(html) {
  const tags = [...html.matchAll(/<div[\s>]|<\/div>/g)];
  let depth = 0;
  for (const [i, m] of tags.entries()) {
    depth += m[0].startsWith("</") ? -1 : 1;
    if (depth === 0) return i === tags.length - 1 && /<\/div>\s*$/.test(html);
  }
  return false;
}
// トップの結果カードから、直下の広告枠の手前まで
function resultCard(html) {
  const start = html.indexOf('<div class="result" id="result"');
  const ad = html.indexOf('<div class="ad-zone" data-ad-unit="result"');
  assert.ok(start > 0 && ad > start, "結果カードか、直下の広告枠が無い");
  return html.slice(start, ad);
}
const kaiyuLink = (key, href) => new RegExp(`<a (?=[^>]*href="${href}")(?=[^>]*data-kaiyu="${key}")[^>]*>`);

// app.js の KAIYU_EVENTS（data-kaiyu の値 → GA4 のイベント名）。読み取れない書き方なら落とす
async function kaiyuEvents() {
  const appJs = await readFile(root("web/public/app.js"), "utf8");
  const entries = (appJs.match(/const KAIYU_EVENTS = \{([^}]*)\}/)?.[1] ?? "").split(",").map((e) => e.trim()).filter(Boolean);
  return Object.fromEntries(entries.map((entry) => {
    const pair = entry.match(/^(\w+): "(\w+)"$/);
    assert.ok(pair, `KAIYU_EVENTS を読み取れない: ${entry}`);
    return [pair[1], pair[2]];
  }));
}

before(async () => {
  const eleventy = new Eleventy(root("web"), root("dist"), {
    configPath: root("eleventy.config.mjs"),
    quietMode: true,
  });
  pages = await eleventy.toJSON();
});

test("全 HTML ページで、?q= を URL から外すスクリプトが ga.js より前にある（本音を GA・広告に送らない）", () => {
  for (const p of htmlPages()) {
    const html = withoutComments(p.content);
    const strip = html.indexOf('url.searchParams.delete("q")');
    const ga = html.indexOf('<script src="/ga.js"></script>');
    assert.ok(strip > 0 && ga > 0, p.url);
    assert.ok(strip < ga, p.url);
  }
});

test("娯楽・ジョークのサイトである旨の注意書きが、全ページのフッターと記事ページの冒頭に出る", () => {
  assert.ok(site.disclaimer, "site.json の disclaimer が空");
  // 注意書きは、そのページの言語で出す（issue #42）。ここに無い言語のページは落とす。
  // 英語の文は、意図せず変わったら気づけるように locales.mjs を参照せず直接書く
  const disclaimers = {
    ja: site.disclaimer,
    en: "This is a humor site that plays with the popular image of Kyoto’s “ikezu.” It is not a guide to how people in Kyoto actually talk.",
  };
  const shown = (html, cls) => {
    const disclaimer = disclaimers[langOf(html)];
    return Boolean(disclaimer) && new RegExp(`class="${cls}">[^<]*${disclaimer}`).test(html);
  };
  for (const p of htmlPages()) assert.ok(shown(p.content, "disclaimer"), p.url);
  for (const p of contentPages()) assert.ok(shown(p.content, "article-disclaimer"), p.url);
});

test("フッターに本家（publisherUrl）へのリンクが全ページに出る", () => {
  assert.ok(site.publisherUrl, "site.json の publisherUrl が空");
  for (const p of htmlPages()) {
    assert.ok(p.content.includes(`href="${site.publisherUrl}"`), p.url);
  }
});

test("インデックス対象のページは description を持ち、canonical と og:url が正しい URL を指す", () => {
  for (const p of htmlPages()) {
    const html = p.content;
    const canonical = attr(html, /<link rel="canonical" href="([^"]*)"/);
    if (isNoindex(html)) {
      assert.equal(canonical, undefined, p.url);
      assert.ok(!html.includes('property="og:'), p.url);
      continue;
    }
    assert.ok(attr(html, /<meta name="description" content="([^"]+)"/), `${p.url} に description が無い`);
    assert.ok(!/undefined/.test(attr(html, /<title>([^<]*)<\/title>/)), `${p.url} の title が組み立てられていない`);
    assert.equal(canonical, site.url + p.url, p.url);
    assert.equal(attr(html, /<meta property="og:url" content="([^"]*)"/), site.url + p.url, p.url);
  }
});

test("JSON-LD は正しい JSON で、description が meta description と一致する（JSON-LD を持つ全ページ）", () => {
  assert.equal(JSON.parse(attr(page("/").content, JSON_LD))["@type"], "WebApplication");
  for (const p of htmlPages().filter((p) => JSON_LD.test(p.content))) {
    const json = JSON.parse(attr(p.content, JSON_LD));
    const meta = decodeEntities(attr(p.content, /<meta name="description" content="([^"]*)"/));
    assert.equal(json.description, meta, p.url);
  }
});

test("英語ページ（/en/）だけが lang=en で、ほかのページは lang=ja のまま。構造化データの言語と運営者名もそろう", () => {
  assert.ok(page("/en/"), "/en/ が生成されていない");
  for (const p of htmlPages()) {
    const lang = p.url === "/en/" ? "en" : "ja";
    assert.equal(langOf(p.content), lang, p.url);
    const raw = attr(p.content, JSON_LD);
    if (!raw || p.url === "/") continue; // トップは WebApplication（index.njk が自前で持つ）
    const json = JSON.parse(raw);
    assert.equal(json.inLanguage, lang, p.url);
    assert.equal(json.publisher.name, lang === "en" ? "Gatowo Studio" : site.publisher, p.url);
  }
});

test("日本語ページの共通部分は日本語の文言と OGP 画像のまま", () => {
  const html = page("/jiten/").content;
  for (const part of ['<p class="meta">公開 <time', "<h2>あわせて読みたい</h2>", 'aria-label="サイト内リンク"', "運営：<a", '<p class="disclaimer">※ ',
                      `<meta property="og:image" content="${site.url}/ogp.png"`, `<meta property="og:image:alt" content="${site.name}"`]) {
    assert.ok(html.includes(part), part);
  }
  assert.equal(locales.ja.updatedLabel, " ／ 更新"); // 更新日は公開日と違うときだけ出る（article.njk）ので、文言の定義を見る
});

test("共通の文言とナビのラベルは、全言語でそろっていて空が無い（欠けると文字の無いリンクや見出しが出る）", async () => {
  const languages = Object.keys(locales);
  for (const lang of languages) {
    assert.deepEqual(Object.keys(locales[lang]).sort(), Object.keys(locales.ja).sort(), lang);
    for (const [key, value] of Object.entries(locales[lang])) assert.ok(value?.trim(), `${lang} の ${key} が空`);
  }
  for (const item of await readJson("web/_data/nav.json")) {
    for (const lang of languages) assert.ok(item.label[lang]?.trim(), `${item.url} の ${lang} のラベルが空`);
  }
});

test("英語ページは canonical・OGP 画像・sitemap が自分の URL を指し、共通部分に日本語の文言が残らない", async () => {
  const html = page("/en/").content;
  assert.equal(attr(html, /<link rel="canonical" href="([^"]*)"/), `${site.url}/en/`);
  assert.ok(page("/sitemap.xml").content.includes(`<loc>${site.url}/en/</loc>`));
  assert.equal(attr(html, /<meta property="og:image" content="([^"]*)"/), site.url + locales.en.ogImage);
  await assert.doesNotReject(access(root(`web/public${locales.en.ogImage}`)), "英語の OGP 画像が公開されない");
  assert.ok(!html.includes("hreflang"), "対になる日本語ページが無いので hreflang は付けない");
  // 日本語を出してよいのは、lang="ja" などを付けた語句・リンク先の URL・<script> の中だけ
  const visible = withoutComments(html)
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<(\w+) lang="(?:ja|zh-Hans)">[\s\S]*?<\/\1>/g, "")
    .replace(/<a href="https?:[^"]*">https?:[^<]*<\/a>/g, "");
  assert.deepEqual(visible.match(/[\u3040-\u30ff\u4e00-\u9fff]+/g), null);
});

test("英語ページの例文は 10 件で、全項目がそろい、日本語は一覧・例文集にある言い回しと一致する", async () => {
  const { classics, originals } = await readPageData("en");
  // 本文と見出しに件数（ten / Six / Four）を書いている
  assert.deepEqual([classics.length, originals.length], [6, 4]);
  const items = [...classics, ...originals];
  const keys = ["id", "honne", "ikezu", "romaji", "literal", "hidden", "note"];
  assertFilled(items, keys, "英語ページの例文");
  const html = page("/en/").content;
  for (const item of items) for (const key of keys) assert.ok(html.includes(item[key]), `${item.id} の ${key} が表示されない`);
  const { entries } = await readPageData("jiten");
  const { scenes } = await readPageData("reibun");
  const told = entries.map((e) => e.phrase);
  const ours = scenes.flatMap((s) => s.examples.map((e) => e.ikezu));
  for (const item of classics) assert.ok(told.includes(item.ikezu), `/jiten/ に無い: ${item.ikezu}`);
  for (const item of originals) assert.ok(ours.includes(item.ikezu), `/reibun/ に無い: ${item.ikezu}`);
});

test("sitemap はインデックス対象のページだけを載せ、robots.txt が sitemap を指す", () => {
  const xml = page("/sitemap.xml").content;
  assert.ok(xml.startsWith("<?xml"), "XML 宣言は先頭に必要");
  for (const p of htmlPages()) {
    const listed = xml.includes(`<loc>${site.url}${p.url}</loc>`);
    assert.equal(listed, !isNoindex(p.content), p.url);
  }
  assert.ok(page("/robots.txt").content.includes(`Sitemap: ${site.url}/sitemap.xml`));
});

test("広告枠は ads.js に定義済みのユニットだけを使い、枠のあるページは ads.js を読み込む", async () => {
  const adsJs = await readFile(root("web/public/ads.js"), "utf8");
  const unitsBlock = adsJs.slice(adsJs.indexOf("const ADSENSE_UNITS"), adsJs.indexOf("\n};"));
  const units = [...unitsBlock.matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]);
  assert.ok(units.length > 0);
  for (const p of htmlPages()) {
    const used = [...p.content.matchAll(/data-ad-unit="([^"]+)"/g)].map((m) => m[1]);
    for (const u of used) assert.ok(units.includes(u), `${p.url}: 未定義のユニット ${u}`);
    assert.equal(p.content.includes('<script src="/ads.js"></script>'), used.length > 0, p.url);
  }
});

test("広告を出す記事ページは記事内広告を 1 枠だけ持つ（オーナー決定・ADR-0003）", () => {
  for (const p of contentPages()) {
    const units = [...p.content.matchAll(/data-ad-unit="([^"]+)"/g)].map((m) => m[1]);
    const hasAds = p.content.includes('<script src="/ads.js"></script>');
    assert.deepEqual(units, hasAds ? ["article"] : [], p.url);
  }
});

test("noindex のページ（404 など中身の無いページ）には広告を出さない（AdSense 規約）", () => {
  for (const p of htmlPages().filter((p) => isNoindex(p.content))) {
    assert.ok(!/ads\.js|adsbygoogle|pagead2|data-ad-unit/.test(p.content), p.url);
  }
});

// 回遊導線（issue #26）。結果カードの中に置き（.result の show に連動）、直下の広告枠との間には置かない（誤クリック分離）。
// data-kaiyu の値は issue #26 で決めた reibun / jiten の 2 種類だけ（イベント名との対応は app.js の KAIYU_EVENTS）。
test("トップの回遊リンクは結果カードの中と「変換の例」の後にあり、計測キーは reibun / jiten だけ", async () => {
  const html = withoutComments(page("/").content);
  const card = resultCard(html);
  assert.ok(cardClosesAtEnd(card), "結果カードと広告枠の間に別の要素がある");
  assert.match(card, /<\/nav>\s*<\/div>\s*$/, "回遊リンクが結果カードの末尾に無い");
  const nav = card.slice(card.lastIndexOf('<nav class="next-links"'));
  assert.match(nav, kaiyuLink("reibun", "/reibun/"));
  assert.match(nav, kaiyuLink("jiten", "/jiten/"));
  const exNote = html.indexOf('class="ex-note"');
  const articleAd = html.indexOf('data-ad-unit="article"');
  assert.ok(exNote > 0 && articleAd > exNote);
  const afterExamples = html.slice(exNote, articleAd);
  assert.match(afterExamples, kaiyuLink("reibun", "/reibun/"), "「変換の例」の後に例文集へのリンクが無い");
  const keys = [...html.matchAll(/data-kaiyu="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(keys)].sort(), ["jiten", "reibun"]);
  // app.js の対応表と食い違うと、そのリンクは黙って数えられなくなる
  const mapped = Object.keys(await kaiyuEvents()).sort();
  assert.deepEqual(mapped, ["jiten", "reibun"], "app.js の KAIYU_EVENTS と data-kaiyu の値が一致しない");
  // 計測する app.js はトップだけが読み込む。他のページに付けても数えられないので付けない
  for (const p of htmlPages().filter((p) => p.url !== "/")) assert.ok(!p.content.includes("data-kaiyu"), p.url);
});

test("記事ページは nav.json に related: true で登録されている（あわせて読みたいに出る）", async () => {
  const nav = await readJson("web/_data/nav.json");
  const related = nav.filter((n) => n.related).map((n) => n.url).sort();
  // シーン別ページは /card/ から辿る（nav に並べない）
  assert.deepEqual(related, contentPages().filter((p) => !isCardScene(p)).map((p) => p.url).sort());
});

// issue #60。「コピー」を押したら app.js が出す。広告枠との間に置かないことは、上の回遊導線のテストが見る
test("リンク付きコピーのボタンは結果カードの中にあり、最初は隠れている", () => {
  assert.match(resultCard(withoutComments(page("/").content)), /<button class="action" id="copylink" hidden>/);
});

// 記事ページの前提（ADR-0004「記事ページを足すときの前提」）。
test("コンテンツページは Article の JSON-LD（公開日 ≦ 更新日）を持ち、sitemap の lastmod が更新日と一致する", () => {
  const sitemap = page("/sitemap.xml").content;
  for (const p of contentPages()) {
    const raw = attr(p.content, JSON_LD);
    assert.ok(raw, `${p.url} に JSON-LD が無い`);
    const json = JSON.parse(raw);
    assert.equal(json["@type"], "Article", p.url);
    assert.match(json.datePublished, /^\d{4}-\d{2}-\d{2}$/, p.url);
    assert.ok(json.dateModified >= json.datePublished, `${p.url} の更新日が公開日より前`);
    const lastmod = new RegExp(`<loc>${site.url}${p.url}</loc>\\s*<lastmod>${json.dateModified}</lastmod>`);
    assert.match(sitemap, lastmod, `${p.url} の sitemap の lastmod が更新日と一致しない`);
  }
});

test("いけず一覧のデータは全項目そろっていて、すべてページに表示される", async () => {
  const { entries } = await readPageData("jiten");
  assertFilled(entries, ["id", "phrase", "honne", "note"], "いけず一覧の項目");
  const rendered = page("/jiten/").content.match(/<section class="entry"/g) ?? [];
  assert.equal(rendered.length, entries.length);
});

test("シーン別いけず例文集のデータは全項目そろっていて、すべてページに表示される", async () => {
  const { scenes } = await readPageData("reibun");
  assertFilled(scenes, ["id", "name", "intro"], "シーン");
  for (const s of scenes) assertFilled(s.examples, ["honne", "ikezu"], `シーン ${s.id} の例文`);
  // 記事内広告は最後のシーンの後ろに置かない（本文の途中に置く枠であり、末尾の「あわせて読みたい」のリンクとも離すため）
  assert.equal(scenes.filter((s) => s.adAfter).length, 1, "adAfter はちょうど 1 シーン");
  assert.ok(!scenes.at(-1).adAfter, "adAfter を最後のシーンに付けない");
  const examples = scenes.flatMap((s) => s.examples);
  const rendered = page("/reibun/").content.match(/<div class="ex">/g) ?? [];
  assert.equal(rendered.length, examples.length);
});

test("本文の「参考[n]」（英語ページは [n]）は参考文献リストの範囲内の番号を指す", () => {
  for (const p of contentPages()) {
    const citation = langOf(p.content) === "en" ? /\[(\d+)\]/g : /参考\[(\d+)\]/g;
    const cited = [...p.content.matchAll(citation)].map((m) => Number(m[1]));
    if (cited.length === 0) continue;
    const refs = p.content.match(/<ol class="refs">([\s\S]*?)<\/ol>/)?.[1] ?? "";
    const count = (refs.match(/<li>/g) ?? []).length;
    assert.ok(Math.max(...cited) <= count, `${p.url}: 参考[${Math.max(...cited)}] に対して参考文献が ${count} 件`);
  }
});

test("サイト内リンクの # の先は、リンク先のページに実在する", () => {
  for (const p of htmlPages()) {
    for (const [, url, id] of p.content.matchAll(/href="(\/[^"#]*)#([^"]+)"/g)) {
      assert.ok(page(url)?.content.includes(` id="${id}"`), `${p.url} → ${url}#${id}`);
    }
  }
});

test("プライバシーポリシーの英語の要約は、日本語版が正本だと書き、本文と同じ更新日を示す", () => {
  const html = page("/privacy.html").content;
  const [body, summary] = html.split('<section id="english-summary" lang="en">');
  assert.ok(summary, "英語の要約が無い");
  assert.ok(summary.includes("The Japanese version is the official text."));
  const updated = attr(body, /最終更新日：(\d{4}-\d{2}-\d{2})/);
  assert.equal(attr(summary, /last updated (\d{4}-\d{2}-\d{2})/), updated);
});

// 保存についての決まった文（日本語）。ポリシーの本文とトップの FAQ で同じ言い方にする
const NOT_ON_OUR_SERVER = "当サイトのサーバーには保存しません";
const MAY_BE_KEPT_BY_ANTHROPIC = /Anthropic[^<。]*では、[^<。]*同社の方針に従って一定期間保存される場合があります/;

test("保存しないと言い切るのは当サイトのサーバーだけで、Anthropic での保存は別に書いて公式説明へリンクする", () => {
  const [body, summary] = page("/privacy.html").content.split('<section id="english-summary" lang="en">');
  const official = '<a href="https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data"';
  const ownServer = { ja: NOT_ON_OUR_SERVER, en: "We do not store it on our server or" };
  assert.ok(body.includes(ownServer.ja));
  assert.match(body, MAY_BE_KEPT_BY_ANTHROPIC);
  assert.ok(body.includes(official), "日本語の本文に公式説明へのリンクが無い");
  assert.ok(summary.includes(ownServer.en));
  assert.match(summary, /Anthropic may keep the text you enter and the result for a period of time/);
  assert.ok(summary.includes(official), "英語の要約に公式説明へのリンクが無い");

  // 当サイトのサーバーについての文を除いた残りに、保存しないという主な言い回しが無いこと
  const denials = [
    /保存(なし|(は|を)?(し|され|いたし|行い|行わ|しており|されており)?(ません|ない))/,
    /(not|never|n[’']t) (be )?(stored?|retain(ed)?|kept|keep)\b|(nothing is|no) (stored|storage|retention)/i,
  ];
  for (const url of ["/", "/en/", "/privacy.html"]) {
    const rest = withoutComments(page(url).content).replaceAll(ownServer.ja, "").replaceAll(ownServer.en, "");
    for (const denial of denials) assert.equal(rest.match(denial)?.[0], undefined, `${url}: 当サイトのサーバー以外についても「保存しない」と読める`);
  }
});

test("トップの FAQ は、保存の質問に「いいえ」で答えず、当サイトと Anthropic での保存を分けて答える", () => {
  const answer = attr(page("/").content, /<dt>入力した本音は保存されますか？<\/dt>\s*<dd>([\s\S]*?)<\/dd>/);
  assert.ok(answer, "保存の質問が FAQ に無い");
  assert.doesNotMatch(answer, /いいえ|いえ、|送信するだけ/, "送り先にも残らないと読める");
  assert.ok(answer.includes(NOT_ON_OUR_SERVER));
  assert.match(answer, MAY_BE_KEPT_BY_ANTHROPIC);
  assert.ok(answer.includes('href="/privacy.html#input-text"'), "ポリシーの該当箇所へのリンクが無い");
});

// web/public のコードが送る GA4 イベント名。名前を読み取れない送り方があれば落とす。
// イベント名のほかに何も送らないことは tests/result-card.test.mjs でも確かめている（app.js のみ）
// track / trackEvent の定義そのもの。書き方を変えたら、ここも直す
const EVENT_HELPER = /const track = \(name\) => window\.gtag\?\.\("event", name\);|function trackEvent\(name\) \{\s*window\.gtag\?\.\("event", name\);\s*\}/g;
function eventNames(code, file) {
  const calls = code.replace(/^\s*\/\/.*$/gm, "").replace(EVENT_HELPER, "");
  assert.doesNotMatch(calls, /gtag[^;]*["'`]event["'`]|dataLayer(?:\?)?\.push\(\s*[{[]/, `${file}: track / trackEvent を通さずにイベントを送っている`);
  const names = [];
  for (const [use, name] of calls.matchAll(/\btrack(?:Event)?\b(?:\("([a-z0-9_]+)"\)|\(name\))?/g)) {
    if (name) names.push(name);
    else assert.ok(file === "app.js" && use === "trackEvent(name)", `${file}: イベント名を読み取れない: ${use}`); // 回遊リンク（KAIYU_EVENTS）
  }
  return names;
}
async function sentEvents() {
  const files = (await readdir(root("web/public"), { recursive: true })).filter((f) => /\.m?js$/.test(f));
  const names = await Promise.all(files.map(async (f) => eventNames(await readFile(root(`web/public/${f}`), "utf8"), f)));
  return [...names.flat(), ...Object.values(await kaiyuEvents())];
}

test("eventNames は、名前を読み取れない送り方を見逃さない", () => {
  assert.deepEqual(eventNames('const track = (name) => window.gtag?.("event", name);\ntrack("a_1");', "x.js"), ["a_1"]);
  for (const code of [
    'const send = (name) => window.gtag?.("event", name); send("a");',
    'gtag("event", "a");',
    "gtag(`event`, `a`);",
    'dataLayer.push({ event: "a" });',
    'window.dataLayer?.push({ event: "a" });',
    'track?.("a");',
    '["a"].forEach(track);',
    "track(name);",
  ]) assert.throws(() => eventNames(code, "x.js"), code);
});

// Google のタグが自動で送るイベントのうち、このサイトで起きるもの（page_view は「閲覧ページ」として説明）。
// scroll と click は GA4 の管理画面の設定（拡張計測機能）によるので、コードからは検出できない
const AUTO_EVENTS = ["click", "first_visit", "scroll", "session_start", "user_engagement"];

test("プライバシーポリシーは、送っている GA4 イベントを日英ともすべて説明する", async () => {
  const sent = [...new Set(await sentEvents())].sort();
  const html = page("/privacy.html").content;
  for (const id of ["analytics-events", "analytics-events-en"]) {
    const list = attr(html, new RegExp(`<ul id="${id}">([\\s\\S]*?)</ul>`)) ?? "";
    const listed = (name) => [...list.matchAll(new RegExp(`<li ${name}="([^"]+)">[^<]+</li>`, "g"))].flatMap((m) => m[1].split(" ")).sort();
    assert.deepEqual(listed("data-events"), sent, `#${id} の data-events が、コードの送るイベントと違う。説明の文も合わせて直す`);
    assert.deepEqual(listed("data-auto-events"), AUTO_EVENTS, `#${id} の data-auto-events が違う`);
  }
});

test("英語ページのフッターだけが、プライバシーポリシーの英語の要約へ直接リンクする", () => {
  for (const p of htmlPages().filter((p) => p.url !== "/privacy.html")) {
    const href = p.url === "/en/" ? "/privacy.html#english-summary" : "/privacy.html";
    assert.ok(p.content.includes(`<a class="footer-link" href="${href}">`), p.url);
  }
});

test("ページ内の項目アンカー（id）は重複しない", () => {
  for (const p of htmlPages()) {
    const ids = [...p.content.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], p.url);
  }
});

test("isoDate は YYYY-MM-DD と YAML の日付だけを受け、それ以外はビルドを止める", () => {
  assert.equal(isoDate("2026-11-11"), "2026-11-11");
  assert.equal(isoDate(new Date(Date.UTC(2026, 10, 11))), "2026-11-11");
  for (const bad of [undefined, "", "2026/11/11", "2026-11-11T00:00+09:00", "2026-13-40", "2026-02-30",
                     new Date("2026-11-11T08:00:00+09:00")]) {
    assert.throws(() => isoDate(bad), String(bad));
  }
});

// コンテンツページ（トップ・プライバシーポリシー以外のインデックス対象ページ）の上限。
// 大量生成コンテンツ規約と、同一 pub ID の本家への波及を避けるためのオーナー決定（2026-11-11・ADR-0004）。
// 上限を変えるのはオーナーの判断を経てから。
const MAX_CONTENT_PAGES = 10;
// 数え方: シーン別ページは数えない（全フレーズをオーナーが PR で確認するツール型ページで、薄い量産ページの波及回避という上限の目的に反しない・2026-12-22 オーナー決定）。
test(`コンテンツページは ${MAX_CONTENT_PAGES} ページ以下（量産しない。/card/<scene>/ は数えない）`, () => {
  const content = contentPages().filter((p) => !isCardScene(p));
  assert.ok(content.length <= MAX_CONTENT_PAGES, `${content.length} ページある: ${content.map((p) => p.url).join(", ")}`);
});

test("ページが参照するローカルのファイルはすべて公開される（web/public か生成ページ）", async () => {
  const generated = new Set(pages.map((p) => p.url));
  for (const p of htmlPages()) {
    const refs = [...withoutComments(p.content).matchAll(/(?:src|href)="(\/[^/"][^"]*)"/g)].map((m) => m[1].replace(/[?#].*$/, ""));
    for (const ref of refs) {
      if (ref.startsWith("/api/") || generated.has(ref)) continue;
      await assert.doesNotReject(access(root(`web/public${ref}`)), `${p.url} → ${ref} が公開されない`);
    }
  }
  await assert.doesNotReject(access(root(`web/public${site.ogImage}`)), "OGP 画像が公開されない");
});

test("本音クイズのページ: 注記・データ・計測イベントがそろい、広告は付けない", async () => {
  const html = page("/quiz/").content;
  assert.ok(html.includes("場面や話す人によって変わります"), "問題ページに「場面で意味が変わる」注記が無い");
  assert.ok(html.includes("ネタとして楽しむ"), "問題ページに「ネタ」注記が無い");
  const data = JSON.parse(attr(html, /<script type="application\/json" id="quiz-data">([\s\S]*?)<\/script>/));
  assert.equal(data.length, 8);
  assert.ok(!html.includes("ad-zone") && !html.includes("/ads.js"), "クイズには広告を出さない");
  const js = await readFile(root("web/public/quiz.js"), "utf8");
  for (const name of ["quiz_start", "quiz_answer", "quiz_result", "quiz_share"]) assert.ok(js.includes(`"${name}"`), name);
  assert.ok(js.includes("場面や話す人で変わります") && js.includes("ネタとして楽しむ"), "結果画面の注記が無い");
});

test("フレーズカード: 6 シーン×10 件の全項目がそろい、シーン別ページがシーンごとの title / description で生成される", async () => {
  const { scenes } = await readJson("web/_data/card.json");
  assert.equal(scenes.length, 6);
  const ids = new Set(scenes.map((s) => s.id));
  assert.equal(ids.size, scenes.length, "シーン id が重複");
  const top = page("/card/").content;
  const titles = new Set();
  const descriptions = new Set();
  for (const s of scenes) {
    assertFilled([s], ["id", "name", "intro"], "シーン");
    assert.equal(s.phrases.length, 10, `${s.id} のフレーズ数`);
    assertFilled(s.phrases, ["phrase", "honne", "reply", "memo"], `シーン ${s.id} のフレーズ`);
    assert.ok(top.includes(`href="/card/${s.id}/"`), `/card/ に ${s.id} へのリンクが無い`);
    const html = page(`/card/${s.id}/`).content;
    assert.equal((html.match(/<section class="card-item"/g) ?? []).length, 10, `${s.id} の表示件数`);
    assert.ok(!isNoindex(html), `${s.id} は index 対象`);
    titles.add(attr(html, /<title>([^<]*)<\/title>/));
    descriptions.add(attr(html, /<meta name="description" content="([^"]*)"/));
    assert.ok(html.includes("場面や話す人によって変わります"), `${s.id} に注記が無い`);
    assert.ok(html.includes('<script src="/card.js">'), `${s.id} が card.js を読まない`);
    assert.ok(!html.includes("ad-zone"), `${s.id} に広告を出さない`);
  }
  assert.equal(titles.size, scenes.length, "title がシーンごとに異なる");
  assert.equal(descriptions.size, scenes.length, "description がシーンごとに異なる");
  const js = await readFile(root("web/public/card.js"), "utf8");
  for (const name of ["card_scene_view", "card_generate", "card_share"]) assert.ok(js.includes(`"${name}"`), name);
  assert.ok(page("/").content.includes('href="/card/"') && page("/quiz/").content.includes('href="/card/"'), "トップとクイズから /card/ へのリンクが無い");
});

// 載せている言い回しには当サイトで作ったものも混ざるので、まとめて「語られる」とは紹介しない（issue #74・2026-12-29 オーナー決定）。
// 注意書きの「そういう含みで語られることがある」は意味の説明なので対象外。
// 「語られ」の有無だけを見るので、定番と自作を書き分けた文でも落ちる。そう書くと決めたときは、このテストも見直す。
test("フレーズカード: シーン別ページの説明文と導入文は、言い回しをまとめて「語られる」ものとして紹介しない", () => {
  const scenePages = htmlPages().filter(isCardScene);
  assert.ok(scenePages.length > 0, "シーン別ページが無い");
  for (const { url, content } of scenePages) {
    const texts = {
      "description": attr(content, /<meta name="description" content="([^"]*)"/),
      "og:description": attr(content, /<meta property="og:description" content="([^"]*)"/),
      "導入文": attr(content, /<p class="article-lead">([^<]*)<\/p>/),
    };
    for (const [label, text] of Object.entries(texts)) {
      assert.ok(text, `${url} の ${label} が無い`);
      assert.ok(!text.includes("語られ"), `${url} の ${label} が、自作の言い回しまで「語られる」ものと読める: ${text}`);
    }
  }
});
