// 生成サイトの不変条件テスト（issue #12・ADR-0004）。Eleventy をメモリ上で実行し、dist/ には書き出さない。
// レイアウトやページを変えたときに、SEO・プライバシー・広告配置の約束を壊していないかを確かめる。
// Netlify のビルドもこのテストが通らないとデプロイしない（netlify.toml）。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Eleventy from "@11ty/eleventy";
import { isoDate } from "../eleventy.config.mjs";

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const readJson = async (rel) => JSON.parse(await readFile(root(rel), "utf8"));
const site = await readJson("web/_data/site.json");

let pages; // { url, content }[]
const page = (url) => pages.find((p) => p.url === url);
const htmlPages = () => pages.filter((p) => p.url.endsWith("/") || p.url.endsWith(".html"));
const isNoindex = (html) => html.includes('<meta name="robots" content="noindex" />');
const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, "");
const attr = (html, re) => html.match(re)?.[1];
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
const kaiyuLink = (key, href) => new RegExp(`<a (?=[^>]*href="${href}")(?=[^>]*data-kaiyu="${key}")[^>]*>`);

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
  const shown = (html, cls) => new RegExp(`class="${cls}">[^<]*${site.disclaimer}`).test(html);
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

test("広告を出す記事ページは記事内広告とマルチプレックスを 1 枠ずつ持つ（オーナー決定・2 枠）", () => {
  for (const p of contentPages()) {
    const units = [...p.content.matchAll(/data-ad-unit="([^"]+)"/g)].map((m) => m[1]).sort();
    const hasAds = p.content.includes('<script src="/ads.js"></script>');
    assert.deepEqual(units, hasAds ? ["article", "multiplex"] : [], p.url);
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
  const resultStart = html.indexOf('<div class="result" id="result"');
  const resultAd = html.indexOf('<div class="ad-zone" data-ad-unit="result"');
  assert.ok(resultStart > 0 && resultAd > resultStart);
  const card = html.slice(resultStart, resultAd);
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
  const appJs = await readFile(root("web/public/app.js"), "utf8");
  const mapped = [...(appJs.match(/const KAIYU_EVENTS = \{([^}]*)\}/)?.[1] ?? "").matchAll(/(\w+):/g)].map((m) => m[1]).sort();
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
  // 記事内広告は最後のシーンの後ろに置かない（末尾のマルチプレックスと近づきすぎるため）
  assert.equal(scenes.filter((s) => s.adAfter).length, 1, "adAfter はちょうど 1 シーン");
  assert.ok(!scenes.at(-1).adAfter, "adAfter を最後のシーンに付けない");
  const examples = scenes.flatMap((s) => s.examples);
  const rendered = page("/reibun/").content.match(/<div class="ex">/g) ?? [];
  assert.equal(rendered.length, examples.length);
});

test("本文の「参考[n]」は参考文献リストの範囲内の番号を指す", () => {
  for (const p of contentPages()) {
    const cited = [...p.content.matchAll(/参考\[(\d+)\]/g)].map((m) => Number(m[1]));
    if (cited.length === 0) continue;
    const refs = p.content.match(/<ol class="refs">([\s\S]*?)<\/ol>/)?.[1] ?? "";
    const count = (refs.match(/<li>/g) ?? []).length;
    assert.ok(Math.max(...cited) <= count, `${p.url}: 参考[${Math.max(...cited)}] に対して参考文献が ${count} 件`);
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
