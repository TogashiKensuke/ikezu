# いけず変換所 — 仕様書

Claude Code でこの仕様を詰めながら開発する。`★要決定★` は着手前に確定させる項目。

---

## 1. 概要

標準語の本音を「嫌味な京都弁(いけず)」に変換する単機能 Web ツール + 周辺コンテンツ。
収益は AdSense。バズ(SNS シェア)による流入を前提に設計する。

## 2. 機能要件

- 本音(標準語)を入力 → ボタン → いけず発言を表示。
- プリセット例文(タップで即変換)を数件用意。答えは用意済みのものを出し、API は呼ばない(`web/public/presets.mjs`)。
- 結果の **コピー / X(Twitter)シェア** ボタン (バズ動線。最重要)。コピーは一言だけ。押した後に「本音とリンクも付けてコピー」を出す。
- 入力上限 50 文字。空・異常入力はやんわり弾く。
- 変換ロジックは `netlify/functions/convert.mjs` ＋ `netlify/functions/lib/*`、システムプロンプトは `netlify/functions/lib/anthropic.mjs` の `SYSTEM_PROMPT`（唯一の正）を参照。

## 3. 技術スタック

| 層 | 採用 |
|---|---|
| フロント | 静的 HTML/CSS/JS（Eleventy でページ生成） |
| API 中継 | Netlify Functions (`/api/convert`) |
| LLM | Claude API `claude-haiku-5-5` |
| ホスティング | Netlify（本家 gatowostudio.com と同一アカウント） |

✅ 決定（2026-05-25）: ホスティングは **Netlify**、公開先は **サブドメイン `ikezu.gatowostudio.com`**。
✅ 移植済み: 中継関数は `netlify/functions/convert.mjs`（＋ `lib/*`）。旧草案 `functions/api/convert.js` は削除済み（2026-05-26）。

## 4. AdSense 要件

前提: AdSense アカウントは既存・**gatowostudio.com は承認済み**（新規取得・サブドメインの別審査ともに不要）。

### やること
- ✅ AdSense は **既存承認済みアカウント（`ca-pub-3511287061760981`）を流用**。2023-03 以降サイト管理は
  ルートドメイン単位のため、`gatowostudio.com` 承認済みなら **サブドメインは別審査・別サイト追加なしで配信可**。
- ✅ `ads.txt` は **既存のルート `gatowostudio.com/ads.txt` がそのまま継承**。同一 pub ID なので追加作業なし。
- ✅ 広告コードは **手動ユニット**で設置（決定）。サブドメインのページに AdSense スクリプトを**直接**埋める
  （プロキシ転送は広告非表示になるため禁止）。
- プライバシーポリシー & Cookie 同意の導線を用意 (必須・新規作成)。

### ポリシー上の注意 (審査落ち・規約違反の典型)
- **コンテンツの実質性**: 変換ツール 1 ページだけだと「価値の低いコンテンツ」で落ちやすい。
  いけず文化の解説・使い方・例文集などの読み物ページを足して実質を持たせる (CLAUDE.md の TODO)。
- **誤クリック誘発の禁止**: 広告を「変換」ボタンや結果カードに密着させない。十分な余白を取る。
- **AI 生成コンテンツ**: ユーザー要求に応じて都度生成する本ツールは問題なし。
  量産した薄いページを大量生成するのは NG。
- プライバシーポリシー必須、Cookie 同意 (EU 流入があるなら Google の同意管理が必要)。

✅ 決定（2026-05-25）: 広告戦略は **(B) 手動ユニットで配置を制御**。
誤クリック規約違反を避けるため、広告は**変換ボタン・結果カードから十分離して**配置する。

## 5. サブドメイン要件

- 公開先サブドメイン名 … ✅ **`ikezu.gatowostudio.com`**
- 親ドメイン … ✅ **`gatowostudio.com`**（本家サイト。`C:\Dev\gatowo-studio`、Netlify 運用）
- ホスティング … ✅ **Netlify**（本家と同一アカウントに ikezu 用サイトを追加）

### 設定手順 (Netlify)
1. ikezu 用の Netlify サイトを作成しデプロイ（本家とは別サイト）。
2. Netlify → Domain management → Custom domains で `ikezu.gatowostudio.com` を追加。
3. `gatowostudio.com` の DNS に `ikezu` の CNAME を追加（Netlify が案内する値を設定）。
4. SSL は Netlify が自動発行。
5. `ads.txt` は既存のルート `gatowostudio.com/ads.txt` が継承（追加作業なし）。

## 6. 非機能要件

- モバイルファースト (流入の大半は SNS → スマホ)。
- OGP/Twitter Card メタを設定。シェア時のカード画像も用意 (バズ効率)。
- 表示は軽量・高速 (静的 1 枚 + 1 API コール)。
- コスト/セキュリティのガードレールは CLAUDE.md を厳守。

## 7. 将来拡張 (任意)

- 変換のトーン選択 (やんわり / 強め)。
- 殿堂入りいけず投稿の共有 (※ユーザー投稿を載せるなら表示権限・モデレーションを別途設計)。
