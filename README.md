# いけず変換所

標準語の本音を、京都人の「いけず」(嫌味な京都弁) に変換する Web アプリ。

公開先は **`ikezu.gatowostudio.com`**（本家 gatowostudio.com と同じ Netlify／AdSense アカウント配下）。
決定の経緯は `docs/decisions/0001-deployment-and-adsense.md` を参照。

## 構成
- `web/` … 静的フロント。`*.njk` を Eleventy で `dist/` に生成（共通レイアウトは `web/_includes/base.njk`）。`web/public/` は素のまま公開
- `netlify/functions/convert.mjs` ＋ `netlify/functions/lib/*` … Claude API 中継 (キー秘匿)
- `netlify/functions/cleanup-ip-records.mjs` … レート制限用の古い IP の記録を消す定期実行（ロジックは `lib/ip-cleanup.mjs`）
- `CLAUDE.md` … Claude Code 用プロジェクトメモリ (最初に読む)
- `SPEC.md` … 仕様書 (AdSense / サブドメイン要件)
- `docs/decisions/` … 設計判断の記録 (ADR)

## ローカル開発（Netlify）
前提: Node.js 22 以上（`package.json` の `engines`）。`package-lock.json` どおりに依存を入れるには `npm ci`。
```bash
npm ci                    # 依存の再現インストール（初回）
npm run dev               # Eleventy の監視サーバー＋Functions を一体で起動（netlify dev）
npm run build             # dist/ に静的サイトを生成
```
環境変数 `ANTHROPIC_API_KEY` はローカルは `.env`（`.gitignore` 済み）、本番は Netlify サイトの環境変数に登録。

## テスト
中継関数の純粋ロジックと、生成サイトの不変条件（SEO・プライバシー・広告配置）を Node 組込み `node:test` で検証:
```bash
npm test
```

## 公開前チェック（必須ゲート）
- [ ] Turnstile を有効化（`web/public/app.js` の `TURNSTILE_SITEKEY` ＋ Netlify 環境変数 `TURNSTILE_SECRET` の両方）
- [ ] Anthropic Console で月間 spend limit ＋ 80% 到達アラート
- [ ] `ANTHROPIC_API_KEY` を Netlify 環境変数に登録（リポジトリには絶対に入れない）

## デプロイ (Netlify)
1. ikezu 用の Netlify サイトを作成し、このリポジトリを連携 (本家とは別サイト)。
2. サイトの環境変数に `ANTHROPIC_API_KEY` を登録。
3. Domain management → Custom domains で `ikezu.gatowostudio.com` を追加。
4. `gatowostudio.com` の DNS に `ikezu` の CNAME を追加 (Netlify 案内値)。SSL は自動発行。

## コスト・暴走対策 (必須)
- Anthropic Console で月間 spend limit を設定。
- 中継関数の `max_tokens` は低め (300)。
- レート制限を `/api/convert` に設定 (Netlify のレート制限 or Turnstile 等)。
- 詳細は CLAUDE.md「コスト・セキュリティ ガードレール」を参照。
