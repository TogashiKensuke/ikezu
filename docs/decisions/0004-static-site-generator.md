# ADR-0004: 静的ページ生成に Eleventy を導入する

- ステータス: 採用
- 日付: 2026-11-11
- 決定者: gatowo（ユーザー）
- 関連: issue #12、#5（コンテンツ拡充）、#13〜#15

## コンテキスト

収益化・SEO の検討（2026-11-11）で、トップ 1 ページだけでは取れる検索クエリに上限があるため、
逆引き辞典・シーン別例文・コラムなどのコンテンツページを足す方針になった。
これまでは「ビルド不要・素の HTML」で、ページごとに `<head>`（GA・OGP・フォント）とフッターを手書きしていた。
ページが増えるとこの重複が同期漏れの原因になる（meta description と JSON-LD の手動同期など）。

## 検討した選択肢

1. **Eleventy**（採用）— 定番の軽量静的サイト生成。共通レイアウト・データファイル・sitemap 生成が標準機能。開発時の依存 1 つ。
2. 自作 Node スクリプト — 依存ゼロだが、テンプレート機能を自前で保守することになる。
3. ビルド不要のまま手書き — ページ数が少ないうちは成り立つが、重複が増え続ける。

## 決定

- Eleventy 3（`@11ty/eleventy`、devDependency・バージョン固定）を導入する。Node は 22 に固定（`netlify.toml`）。
- 入力は `web/`、出力は `dist/`（git 管理外）。
- **公開されるのは「`web/public/` の中身（そのままコピー）」と「`web/*.njk` から生成したページ」だけ**。置き場所で公開可否が決まる。
- ページは共通レイアウト `web/_includes/base.njk` を継承する。front matter の項目（title / description / ogType / noindex / ads / frameClass …）は
  `base.njk` 冒頭のコメントが正本。サイト共通の値は `web/_data/site.json`、フッターのサイト内ナビは `web/_data/nav.json`。
- ブラウザで動く JS は責務ごとに分ける（すべてビルドを通さず素のまま配信）:
  - `ga.js` … 同意の既定値（Consent Mode v2。広告にも効く）＋ GA4 基本タグ。全ページ。
  - `ads.js` … AdSense の手動ユニット。`ads: true` のページだけ。ページは `<div class="ad-zone" data-ad-unit="キー">` で枠を宣言する。
  - `app.js` … 変換画面。トップだけ。
- `?q=`（本音のプリフィル）を URL から外す処理は `base.njk` の `<head>` 先頭に置き、**全ページ共通で ga.js より前**に実行する。
- 読み物ページの見た目は `styles.css` の `.prose`（front matter `frameClass: prose`）に一本化する。
- 新しいページの URL は `/name/` 形式（Eleventy 既定）。既存の `/privacy.html` は URL を変えない。
- `sitemap.xml` と `robots.txt` はテンプレートから生成する（noindex のページは sitemap に載せない）。
- 生成サイトの不変条件を `tests/site.test.mjs` で検証し、**Netlify のビルドはテストが通らないとデプロイしない**（`npm test && npm run build`）。
  検証内容: ?q= の除去が全ページで GA より前／description・canonical・og:url／JSON-LD と meta の一致／sitemap と robots／
  広告ユニットの定義とページの枠の対応／noindex ページに広告を出さない／参照するローカルファイルが公開されること。
- テストを CI（GitHub Actions）ではなく Netlify のビルド内で回すのは、main に直接 push して公開する運用だから
  （CI だと失敗しても公開は止まらない）。テストは `tests/test-env.mjs` で本番の環境変数を消してから動く。

## 範囲の制約（量産しない）

ビルド工程の導入は**共通レイアウトのため**であり、ページの量産のためではない。
Google の大量生成コンテンツ規約（scaled content abuse）と、同一 pub ID の本家への波及を避けるため、
**コンテンツページは当面 10 ページ以下、すべてオーナー確認後に公開**する（2026-11-11 オーナー決定）。
上限は `tests/site.test.mjs` の `MAX_CONTENT_PAGES` で強制する（超えるとビルドが通らない）。
ページに `ads: true` を付けるかどうかも、中身の量を見てオーナーが確認する（中身の薄いページに広告を出さない）。

## 記事ページを足すときの前提（#13 の最初の差分で入れる）

- `base.njk` を継承する記事レイアウト（`article.njk`）を作り、Article の JSON-LD を front matter から組み立てる（ページに手書きしない）。
- 記事の front matter に `published` / `updated` を必須で手書きし、JSON-LD の日付と sitemap の `lastmod` はそこからだけ出す（ファイル日時は使わない）。
- JSON-LD のテストを「JSON-LD を持つ全ページ」に広げる。
- 項目は `web/_includes/macros.njk` の `entry()`（表向きの言葉 → 本音 → 解説）、変換例は `example()` で出す。
- ページだけで使うデータは隣の `ページ名.11tydata.json` に置く（`_data/` はサイト全体で使うものだけ）。
- 項目ごとに変換画面へのリンク（`/?q=`）は付けない。1 ページで何度も変換を誘うと API 代と日次上限を食うため、
  末尾に変換所への導線を 1 つ置く（#13・2026-11-11 オーナー決定）。
- 事実として紹介するもの（広く知られた定番）と、当サイトの作例ははっきり分けて表示する（#13・2026-11-11 オーナー決定）。
- パンくず（BreadcrumbList）は、URL に階層ができるまで入れない（今は全ページが 1 階層で効果が薄い）。

## 結果と影響

- 移行前後で、トップとプライバシーポリシーの画面をヘッドレス Chrome で撮って比べ、見た目が変わらないことを確認した。
- 出力 HTML の変更点（意図したもの）:
  - プライバシーポリシーに OGP タグと、共通フッター（サイト内ナビ）が付いた。本文末尾の「もどる」リンクはフッターのナビに置き換えた。
  - 404 ページが GA を読み込むようになった（壊れたリンクの把握のため。?q= は全ページ共通で除去済み）。
  - sitemap から `lastmod` を外した（ビルド環境ではファイル日時が当てにならないため）。プライバシーポリシーの `robots: all`（既定と同じ）を外した。
- `npm audit` の警告（8 件）は既存の `@netlify/blobs` 経由のもので、Eleventy 由来ではない。
