// Eleventy（静的ページ生成）設定 — issue #12・ADR-0004
//
// 公開されるもの = 「web/public/ の中身（そのままコピー）」＋「web/*.njk から生成したページ」だけ。
// web/ 直下にメモや作業ファイルを置いても公開されない（置き場所で公開可否が決まる）。
//
// templateFormats を njk のみにしているのは、ページが base.njk のブロック（head / main / footerNotes …）を
// 継承する作りのため。Markdown は {% extends %} を使えないので、読み物も njk で書く。
export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "web/public": "/" });

  // JSON-LD 用。JSON.stringify に加えて "<" をエスケープし、値に "</script>" が入っても script 要素を閉じさせない。
  eleventyConfig.addFilter("json", (value) => JSON.stringify(value).replace(/</g, "\\u003c"));

  return {
    dir: { input: "web", output: "dist" },
    templateFormats: ["njk"],
  };
}
