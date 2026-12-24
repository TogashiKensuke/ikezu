// 共通レイアウト（base.njk / article.njk）が出す文言。ページの front matter の lang（省略時 ja）で選ぶ。
// 日本語のサイト名・注意書きなどは site.json が正本なので、ここでは写さずに参照する。
// 値の前後の空白は、そのまま表示の区切りになる。
// 広告のラベルだけは web/public/ads.js にある（ビルドを通さずに配信するため）。言語を足すときは両方を直す。
import { readFile } from "node:fs/promises";

const site = JSON.parse(await readFile(new URL("./site.json", import.meta.url), "utf8"));

export default {
  ja: {
    siteName: site.name,
    publisher: site.publisher,
    disclaimer: site.disclaimer,
    ogImage: site.ogImage,
    disclaimerMark: "※ ",
    siteNavLabel: "サイト内リンク",
    publisherPrefix: "運営：",
    publishedLabel: "公開",
    updatedLabel: " ／ 更新",
    relatedHeading: "あわせて読みたい",
  },
  en: {
    siteName: "Ikezu Henkanjo",
    publisher: "Gatowo Studio",
    disclaimer: "This is a humor site that plays with the popular image of Kyoto’s “ikezu.” It is not a guide to how people in Kyoto actually talk.",
    ogImage: "/ogp-en.png",
    disclaimerMark: "Note: ",
    siteNavLabel: "Site links",
    publisherPrefix: "Published by ",
    publishedLabel: "Published",
    updatedLabel: " / Updated",
    relatedHeading: "More on this site (in Japanese)",
  },
};
