// Eleventy（静的ページ生成）設定 — issue #12・ADR-0004
//
// 公開されるもの = 「web/public/ の中身（そのままコピー）」＋「web/*.njk から生成したページ」だけ。
// web/ 直下にメモや作業ファイルを置いても公開されない（置き場所で公開可否が決まる）。
//
// templateFormats を njk のみにしているのは、ページが base.njk のブロック（head / main / footerNotes …）を
// 継承する作りのため。Markdown は {% extends %} を使えないので、読み物も njk で書く。

// 記事の日付（front matter の published / updated）を YYYY-MM-DD にそろえる。tests/site.test.mjs で単体テスト。
// YAML は引用符なしの日付を Date（UTC 0 時）に変換するので Date も受ける。文字列は YYYY-MM-DD だけを受ける
// （"2026/11/11" などはローカル時刻で解釈され、実行環境のタイムゾーンで日付がずれるため）。不正ならビルドを止める。
export function isoDate(value) {
  if (!value) throw new Error("published / updated が未指定（記事ページでは必須）");
  if (typeof value === "string" && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`日付は YYYY-MM-DD で書く: ${value}`);
  }
  // YAML に時刻付きで書くと UTC 換算で日付がずれ得るので、Date は「日付だけ（UTC 0 時）」のものだけ受ける
  if (value instanceof Date && value.getTime() % 86400000 !== 0) {
    throw new Error(`日付は時刻なしの YYYY-MM-DD で書く: ${value.toISOString()}`);
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`日付として読めない: ${value}`);
  const iso = date.toISOString().slice(0, 10);
  // "2026-02-30" のような存在しない日付は Date が翌月に繰り越すので、入力と一致しなければ止める
  if (typeof value === "string" && iso !== value) throw new Error(`存在しない日付: ${value}`);
  return iso;
}

export default function (eleventyConfig) {
  eleventyConfig.addPassthroughCopy({ "web/public": "/" });

  // JSON-LD 用。JSON.stringify に加えて "<" をエスケープし、値に "</script>" が入っても script 要素を閉じさせない。
  eleventyConfig.addFilter("json", (value) => JSON.stringify(value).replace(/</g, "\\u003c"));
  eleventyConfig.addFilter("isoDate", isoDate);

  return {
    dir: { input: "web", output: "dist" },
    templateFormats: ["njk"],
  };
}
