# いけず変換所 — プロジェクトコンテキスト

標準語の「本音」を、京都人の「いけず」(嫌味な京都弁) に変換する Web アプリ。
このファイルは Claude Code 用のプロジェクトメモリ。**作業を始める前に必ず読むこと。**

---

## コンセプト / 差別化

- 既存の京都弁変換サイトは「はんなり・かわいい」方向の **語尾変換** が中心。
- 本アプリは **「嫌味(いけず)」特化**。表向きは丁寧・好意的、裏に棘 ── という *意味的な言い換え* が核。
- この変換は辞書・正規表現のルールベースでは原理的に作れず、**LLM が必須**。
  そこが参入障壁であり、本アプリの差別化ポイント。

## アーキテクチャ

- フロント: 静的サイト (`web/index.html` ＋ `web/styles.css` ＋ `web/app.js`、フレームワーク無し・ビルド不要)
- バックエンド: Netlify Functions の関数 1 個（中継）
  - ブラウザ → `POST /api/convert` → 関数内で Claude API を呼ぶ
  - **API キーは関数の環境変数 `ANTHROPIC_API_KEY` のみ。クライアントには絶対に出さない。**
  - 実装は `netlify/functions/convert.mjs`（薄い HTTP ハンドラ）＋ `netlify/functions/lib/*`
    （`anthropic` / `ratelimit` / `security` / `validation` に責務分割）。ルーティングは関数側の
    `export const config = { path: "/api/convert" }` で定義（`netlify.toml` に redirects 不要）。
- モデル: 本番は `claude-haiku-4-5` (短文変換は Haiku で十分・最安)
- ホスティング: **Netlify**。公開先は **サブドメイン `ikezu.gatowostudio.com`**。
  本家 gatowostudio.com（`C:\Dev\gatowo-studio`）と**同じ Netlify／同じ AdSense アカウント**配下。

## 変換ロジック (重要)

- 内部的に「①無理やりポジティブに再解釈 → ②京都弁化」の **2 ステップ**で *考えさせる* (Chain-of-Thought)。入力の本音はこの前段の材料。
  ※「①無理やり肯定」を挟むと出力の質と一貫性が上がる。フラットに「嫌味にして」と頼むより良い。
- **ただし手順や中間結果は UI に出さない。** 最終的な「いけず発言」だけを返す。
- 変換品質の調整は、下記システムプロンプトの few-shot をいじって行う。

## システムプロンプト (アプリの中核資産)

システムプロンプトの**実体は `netlify/functions/lib/anthropic.mjs` の `SYSTEM_PROMPT` 定数が唯一の正**。
変更は必ずそのファイルで行う。**二重管理・同期漏れを避けるため、ここには全文を転記しない。**

設計の要点（プロンプトを変える際の指針）:
- 内部で「①否定的な本音を無理やりポジティブに再解釈 → ②それを踏まえ京都弁の棘のある一言に仕立てる」の2ステップ（Chain-of-Thought）を踏ませる。途中経過は一切出力させない。
- 出力は最終の「いけず発言」のみ。`{"ikezu": "..."}` の JSON 1 個（前置き・説明・コードブロックなし）。
- **短く一言で**（20〜40字目安）。品質・トーンの調整は few-shot 例で行う（「帰ってほしい」系には「ぶぶ漬けでもどうどす?」型を例示済み）。

## コスト・セキュリティ ガードレール (必ず守る)

- API キーはサーバー (環境変数) のみ。フロント JS・リポジトリに絶対書かない。
- **Anthropic Console で月間 spend limit を設定（公開前の必須ゲート）**。初期上限は月 1,000〜2,000 円、
  80% 到達で使用量アラート通知を設定。これは外部コンソール操作なので人手で実施する。
  spend limit は「赤字を防ぐ」のではなく**損失の上限を固定**するもの（最悪でも上限額で API が止まるだけ）。
- **コスト目安**: 1 変換 ≈ **0.1〜0.2 円**（Haiku 4.5 = 入力 $1 / 出力 $5 per 1M tok、`max_tokens 256`上限＋短い出力＋入力50字上限＋
  prompt caching 前提）。月 2,000 円上限 ≈ 約 7,000〜10,000 変換。通常利用（1 訪問 1 変換＋広告閲覧）なら
  AdSense 収益と均衡〜微黒。**赤字化の主因は「レート制限なしの悪用」と「1PV で多数変換」**なので、
  レート制限を公開ゲートにする（`docs/decisions/0002-known-gaps.md` B 参照）。
- 出力の短さは**システムプロンプト**で制御する。`max_tokens`(256) は「事故防止の天井」であって長さ制御ではない（途中切れは失敗扱いなので余裕を持たせる）。
- システムプロンプトに **prompt caching** (`cache_control`) を効かせる (固定部分が 90% 引き)。
- `/api/convert` に **レート制限＋コスト天井**（実装済み・Netlify Blobs）。IPごと（既定 10分/10回）＋ **全体日次キャップ**（env `IKEZU_DAILY_CAP`・既定 250/日＝spend limit と整合）。超過は 429／503 で Anthropic を呼ばず課金ゼロ。Blobs 障害時は fail-open（最終防衛は spend limit）。⚠️ Netlify では Cloudflare のレート制限ルールは使えないため、bot の本命防御は Turnstile（フロント→関数で検証）。**Turnstile・Origin/Referer・spend limit は本番公開の必須ゲート**。詳細は `docs/decisions/0002-known-gaps.md`。
- 入力は **50 文字で上限チェック**（`MAX_INPUT_CHARS`・フロント `maxlength` と同期）。空入力・異常入力は弾く。

## デプロイ / 広告 決定事項（2026-05-25 確定）

詳細な判断経緯は `docs/decisions/0001-deployment-and-adsense.md` を参照。

- **方針 B（独立サブドメイン）を採用**。`ikezu.gatowostudio.com` として、本家 gatowostudio.com とは
  別ビルド・別デプロイの独立アプリにする。草案の和風デザイン（`web/index.html`）をそのまま生かす。
  （対案 A＝本家に `/tools/ikezu/` として同一ビルド統合、は不採用。広告配信が不調なら A への移行を再検討する。）
- **AdSense は既存承認を流用**：
  - パブリッシャー ID は本家と同じ **`ca-pub-3511287061760981`**。
  - **サブドメインに別審査は不要**。2023-03 以降 AdSense のサイト管理は**ルートドメイン単位**で、
    `gatowostudio.com` 承認済みなら配下サブドメインはそのまま広告配信できる（Google 公式ヘルプ確認済み）。
  - ルートの `gatowostudio.com/ads.txt` が継承されるため、**同一 pub ID なら ads.txt の追加作業も不要**。
  - ⚠️ **プロキシ転送（`/tools/x` → 200 rewrite → サブドメイン）は広告が表示されない**ので禁止。
    サブドメインのページに **AdSense スクリプトを直接埋める**こと。
  - 配信構成（A+B、2026-05-25 決定。詳細は `docs/decisions/0003-ad-display-strategy.md`）:
    **自動広告 Vignette（全画面・遷移時）＋アンカー**、および**結果直下の手動ディスプレイ広告**
    （結果カードのボタンから余白＋「広告」ラベル＋区切り線で分離）。
    ⚠️ **変換結果を広告で覆って閉じさせる「強制ポップアップ」は AdSense 規約違反（ポップアップ／強制インタラクション）→ 不採用**。
    コードは `web/app.js` の `ADSENSE_ENABLED`（公開時 true）/`ADSENSE_SLOT` で制御。
  - **同意管理は Google 認定 CMP（AdSense「プライバシーとメッセージ」）に委譲**（2026-05-25 決定）。
    自作の Cookie 同意バナーは撤去済み。EEA/英国/スイスは Google が同意メッセージを自動表示する。
- **新規に作る必要があるもの**：プライバシーポリシーページ ＋ Cookie 同意バナー（AdSense 必須）。
  本家 `C:\Dev\gatowo-studio` の `src/pages/privacy-policy.astro` と
  `src/features/tools/solotask/components/CookieConsent.tsx` を参考にできる。

## コーディング規約

- 依存は最小限。ビルド不要・素の HTML/JS で動くことを優先。
- 1 回の変換 = 1 API コール。無駄な多段呼び出しをしない。
- エラー時もユーザーには京都弁トーンのやわらかいメッセージを返す (世界観維持)。

## これからやること (詳細は SPEC.md)

1. [x] **中継関数を Netlify Functions 形式へ移植**（`netlify/functions/convert.mjs`）＋ `netlify.toml`。単体テスト17件 pass
2. [ ] **Netlify サイト作成＋サブドメイン公開**（`ikezu.gatowostudio.com` を Custom domains に追加、`ANTHROPIC_API_KEY` を環境変数に登録）
3. [x] **AdSense 手動ユニット設置**（同意後に `web/app.js` から `web/index.html` の `#ad-zone` へ読み込み・結果カードから離して配置）
4. [x] **プライバシーポリシー ＋ Cookie 同意バナー**（`web/privacy.html`＋同意後に広告ロード）
5. [x] **OGP / SNS シェア対応**（`ikezu.gatowostudio.com` 用に差し替え済み）
6. [ ] コンテンツ拡充（任意・運用中のポリシー対策）。使い方・いけず文化のコラム・例文ギャラリー等で実質を持たせる
      ※サブドメインは別審査こそ不要だが、薄いページは運用中のポリシー措置対象になり得る

### 公開前に必要な手動設定（コード側は実装済み・値の投入待ち）
- `web/app.js` の `TURNSTILE_SITEKEY` ＋ Netlify env `TURNSTILE_SECRET`（bot 対策の本命・両方必須）
- `web/app.js` の `ADSENSE_ENABLED=true` ＋ `ADSENSE_SLOT`（結果直下の手動ユニットID）。
  AdSense 管理画面で**自動広告の Vignette（全画面）とアンカーを有効化**する
- ✅ `web/ogp.png`（1200×630）生成済み（`web/ogp.svg` ／ `docs/ogp-template.html` から再生成可）
- Anthropic Console の月間 spend limit ＋ 80% アラート
- AdSense「プライバシーとメッセージ」で Google 認定 CMP（GDPR メッセージ）を有効化（EEA 同意管理）

## 開発・デプロイ（Netlify）

- ローカル起動: `npx netlify dev`（静的フロント＋Functions を一体で起動）
- テスト: `node --test "netlify/functions/**/*.test.mjs"`（依存ゼロ・Node 組込み）
- 環境変数: `ANTHROPIC_API_KEY` をローカルは `.dev.vars` ではなく Netlify 流儀の `.env` / `netlify env` に、
  本番は Netlify サイトの環境変数に登録（`.gitignore` 済み）
- デプロイ: ikezu 用の Netlify サイトに GitHub 連携で push 自動デプロイ
- 公開ドメイン: Netlify の Custom domains で `ikezu.gatowostudio.com` を追加（SSL 自動発行）
