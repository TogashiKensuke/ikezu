# デプロイ手順書（Netlify / ikezu.gatowostudio.com）

本家 gatowostudio.com とは**別サイト**として、同じ Netlify アカウントに作る。
リポジトリ構成（publish=`web` / functions=`netlify/functions`）は `netlify.toml` に定義済み。

## 0. 公開前チェックリスト（すべて満たすまで本番公開しない）

- [ ] Netlify サイト作成・リポジトリ連携
- [ ] 環境変数 `ANTHROPIC_API_KEY` を登録（**必須**）
- [ ] AdSense「プライバシーとメッセージ」で **CMP（GDPR メッセージ）有効化**
- [ ] AdSense **自動広告で Vignette（全画面）とアンカーをオン**
- [ ] 広告ユニット作成 → `web/index.html` の `ADSENSE_SLOT` に設定し `ADSENSE_ENABLED=true`
- [ ] Cloudflare Turnstile 登録 → `TURNSTILE_SITEKEY`（フロント）＋ `TURNSTILE_SECRET`（Netlify env）
- [ ] `web/ogp.png`（1200×630）を配置（`web/ogp.svg` / `docs/ogp-template.html` から生成）
- [ ] Anthropic Console で月間 spend limit ＋ 80% アラート
- [ ] カスタムドメイン `ikezu.gatowostudio.com` 追加・SSL 発行

## 1. Netlify サイト作成

- 推奨: GitHub にリポジトリを作成 → Netlify で「Add new site → Import an existing project」で連携（main プッシュ自動デプロイ）。
- 手動でも可: プロジェクト直下で `npx netlify deploy`（初回 `npx netlify init`）。
- ビルド設定は `netlify.toml` が持つ（build command なし / publish=`web` / functions=`netlify/functions`）。追加設定は不要。

## 2. 環境変数（Site settings → Environment variables）

| 変数 | 必須 | 用途 |
|---|---|---|
| `ANTHROPIC_API_KEY` | 必須 | Claude API キー（サーバ専用・絶対に公開しない） |
| `TURNSTILE_SECRET` | **本番必須** | Turnstile 検証。**本番で未設定だと `/api/convert` は 503（fail-closed）**。コストドレイン対策の入口 |
| `IKEZU_DAILY_CAP` | 任意 | 全体の1日あたり変換上限（既定 250）。spend limit と整合させる。バズ時に一時的に上げる |
| `IKEZU_IP_MAX` | 任意 | 1IP あたりの上限回数（既定 10） |
| `IKEZU_IP_WINDOW_MIN` | 任意 | 上記 IP 上限のウィンドウ分数（既定 10 分） |

> ⚠️ `ANTHROPIC_API_KEY` と `TURNSTILE_SECRET` は Netlify の環境変数に**直接**入力する。リポジトリ・チャットには絶対に書かない。
> ℹ️ レート制限／日次キャップの状態は **Netlify Blobs**（`ikezu-rate` ストア）に保存。Netlify 上では自動で有効になり追加設定不要。
>    関数の依存（`@netlify/blobs`）は Netlify が `package.json` を見て自動 `npm install` する。ローカル開発時は初回に `npm install` を実行。

## 3. カスタムドメイン

1. Site → Domain management → Add custom domain → `ikezu.gatowostudio.com`。
2. `gatowostudio.com` の DNS に `ikezu` の **CNAME** を Netlify 案内値（`<site>.netlify.app`）へ向ける。
   - gatowostudio.com を Netlify DNS で管理しているなら、CNAME は自動作成される。
3. SSL（Let's Encrypt）は Netlify が自動発行（反映まで数分〜）。

## 4. AdSense（管理画面）

1. **プライバシーとメッセージ** → GDPR メッセージ（CMP）を作成・公開（EEA 同意管理）。
2. **自動広告** → サイトを追加し、**Vignette（全画面）** と **アンカー** をオン。
3. **広告 → 広告ユニット** で手動ディスプレイユニットを作成 → スロットIDを取得。
   - `web/index.html` の `ADSENSE_SLOT` に貼り、`ADSENSE_ENABLED` を `true` に。
4. ※ ads.txt は本家ルート `gatowostudio.com/ads.txt`（同一 pub ID）が継承するので追加不要。

## 5. コスト・暴走対策

- **レート制限／日次キャップは実装済み**（Netlify Blobs）。IPごと 10分/10回 ＋ 全体日次 `IKEZU_DAILY_CAP`（既定 250/日）。
  超過時はそれぞれ 429／503 を返し Anthropic を呼ばない（＝課金ゼロ）。`IKEZU_DAILY_CAP` は spend limit と整合させる。
- Anthropic Console → 月間 spend limit を設定（初期 1,000〜2,000 円）＋ 80% 到達アラート（**最後の堤防**）。
- 公開直後はトラフィックと使用量を観察。異常があれば `IKEZU_DAILY_CAP` を絞る／`ADSENSE_ENABLED=false`／サイト一時停止。

## 6. 公開後の動作確認

- `https://ikezu.gatowostudio.com/` 表示、変換が動く（`/api/convert` が 200）。
- 広告: Vignette（ページ遷移時）・アンカー・結果直下ユニットの表示。
- OGP: X / Facebook のカードバリデータで `ogp.png` が出るか。
- Turnstile: secret 設定時、変換にトークン検証がかかるか。

## ロールバック

- Netlify は Deploys からワンクリックで以前のデプロイへロールバック可能。
- 緊急時は `ADSENSE_ENABLED=false` に戻す／環境変数を外す／サイトを Unpublish。
