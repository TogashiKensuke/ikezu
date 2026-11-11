// 生成サイトの不変条件テスト（issue #12・ADR-0004）。Eleventy をメモリ上で実行し、dist/ には書き出さない。
// レイアウトやページを変えたときに、SEO・プライバシー・広告配置の約束を壊していないかを確かめる。
// Netlify のビルドもこのテストが通らないとデプロイしない（netlify.toml）。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import Eleventy from "@11ty/eleventy";

const root = (rel) => fileURLToPath(new URL(`../${rel}`, import.meta.url));
const site = JSON.parse(await readFile(root("web/_data/site.json"), "utf8"));

let pages; // { url, content }[]
const page = (url) => pages.find((p) => p.url === url);
const htmlPages = () => pages.filter((p) => p.url.endsWith("/") || p.url.endsWith(".html"));
const isNoindex = (html) => html.includes('<meta name="robots" content="noindex" />');
const withoutComments = (html) => html.replace(/<!--[\s\S]*?-->/g, "");
const attr = (html, re) => html.match(re)?.[1];
const decodeEntities = (s) =>
  s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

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

test("JSON-LD は正しい JSON で、description が meta description と一致する", () => {
  const html = page("/").content;
  const json = JSON.parse(attr(html, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/));
  const meta = decodeEntities(attr(html, /<meta name="description" content="([^"]*)"/));
  assert.equal(json["@type"], "WebApplication");
  assert.equal(json.description, meta);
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

test("noindex のページ（404 など中身の無いページ）には広告を出さない（AdSense 規約）", () => {
  for (const p of htmlPages().filter((p) => isNoindex(p.content))) {
    assert.ok(!/ads\.js|adsbygoogle|pagead2|data-ad-unit/.test(p.content), p.url);
  }
});

// 記事ページの前提（ADR-0004「記事ページを足すときの前提」）。今は該当ページが無いので何も検査しないが、
// #13 以降でコンテンツページが入った時点で効き始める。
test("コンテンツページは Article の JSON-LD（公開日・更新日つき）を持つ", () => {
  const content = htmlPages().filter((p) => !isNoindex(p.content) && !["/", "/privacy.html"].includes(p.url));
  for (const p of content) {
    const raw = attr(p.content, /<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    assert.ok(raw, `${p.url} に JSON-LD が無い`);
    const json = JSON.parse(raw);
    assert.equal(json["@type"], "Article", p.url);
    assert.ok(json.datePublished && json.dateModified, `${p.url} に公開日・更新日が無い`);
  }
});

// コンテンツページ（トップ・プライバシーポリシー以外のインデックス対象ページ）の上限。
// 大量生成コンテンツ規約と、同一 pub ID の本家への波及を避けるためのオーナー決定（2026-11-11・ADR-0004）。
// 上限を変えるのはオーナーの判断を経てから。
const MAX_CONTENT_PAGES = 10;
test(`コンテンツページは ${MAX_CONTENT_PAGES} ページ以下（量産しない）`, () => {
  const content = htmlPages().filter((p) => !isNoindex(p.content) && !["/", "/privacy.html"].includes(p.url));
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
