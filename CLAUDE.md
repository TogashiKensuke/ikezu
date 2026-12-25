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

- フロント: 静的サイト。ページは `web/*.njk`（共通レイアウト `web/_includes/base.njk`）を **Eleventy** で `dist/` に生成する
  （issue #12・ADR-0004）。`web/public/`（`app.js`＝変換画面・`ads.js`＝広告・`ga.js`＝同意の既定値と GA・`styles.css`・画像）は
  素のまま丸ごとコピーされる。**公開されるのは `web/public/` の中身と `web/*.njk` から生成したページだけ**。クライアント側フレームワークは無し
- バックエンド: Netlify Functions の関数 2 個（変換の中継 `convert.mjs` と、古い IP の記録を消す定期実行 `cleanup-ip-records.mjs`＝ADR-0002）
  - ブラウザ → `POST /api/convert` → 関数内で Claude API を呼ぶ
  - **API キーは関数の環境変数 `ANTHROPIC_API_KEY` のみ。クライアントには絶対に出さない。**
  - 変換の実装は `netlify/functions/convert.mjs`（薄い HTTP ハンドラ）＋ `netlify/functions/lib/*`
    （`anthropic` / `log` / `ratelimit` / `security` / `validation` に責務分割。掃除のロジックは `ip-cleanup`）。ルーティングは関数側の
    `export const config = { path: "/api/convert" }` で定義（`netlify.toml` に redirects 不要）。
- モデル: 本番は `claude-haiku-5-5`・思考量 medium (短文変換は Haiku で十分・最安)。
  プリセット例文は API を呼ばず `web/public/presets.mjs` の用意済みの答えを出す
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
- **コスト目安**: 1 変換 ≈ **0.02〜0.05 円**（2026-12-24 に 20 本で実測。Haiku 5.5 = 入力 $0.10 / 出力 $0.50 per 1M tok・155 円/ドル換算。
  上側は prompt caching が外れたとき）。既定の日次キャップ 250 回/日なら月 150〜400 円ほど。通常利用（1 訪問 1 変換＋広告閲覧）なら
  AdSense 収益と均衡〜微黒（旧単価 0.2 円台のときの評価）。**赤字化の主因は「レート制限なしの悪用」と「1PV で多数変換」**なので、
  レート制限を公開ゲートにする（`docs/decisions/0002-known-gaps.md` B 参照）。
- 出力の短さは**システムプロンプト**で制御する。`max_tokens`(2048・思考の分を含む) は「事故防止の天井」であって長さ制御ではない（途中切れは失敗扱いなので余裕を持たせる）。
- システムプロンプトに **prompt caching** (`cache_control`) を効かせる (固定部分が 90% 引き)。
  モデルごとに最小トークン数があり、下回ると黙って無効になる（Haiku 5.5 は 512、旧 Haiku 4.5 は 4,096 で効いていなかった）。モデルを変えるときは確認する。
- `/api/convert` に **レート制限＋コスト天井**（実装済み・Netlify Blobs）。IPごと（既定 10分/10回）＋ **全体日次キャップ**（env `IKEZU_DAILY_CAP`・既定 250/日＝旧モデルの単価で決めた値・見直しは issue #37）。超過は 429／503 で Anthropic を呼ばず課金ゼロ。⚠️ Netlify では Cloudflare のレート制限ルールは使えないため、bot の本命防御は Turnstile（フロント→関数で検証）。**Turnstile・Origin/Referer・spend limit は本番公開の必須ゲート**。詳細は `docs/decisions/0002-known-gaps.md`。
- **設定漏れ・障害時は変換を止める**: Turnstile の鍵が無い（403）、日次キャップの Blobs を読めない・通信できない（503。書き込みを拒否されただけでは止めない＝オーナー決定・ADR-0002 の競合対策）。
  例外はローカル開発だけ（ADR-0002「環境の判定」）。IPごとの制限は、Blobs 障害時も通す。
- 入力は **50 文字で上限チェック**（`MAX_INPUT_CHARS`・フロント `maxlength` と同期）。空入力・異常入力は弾く。

## デプロイ / 広告 決定事項（2026-05-25 確定）

詳細な判断経緯は `docs/decisions/0001-deployment-and-adsense.md` を参照。

- **方針 B（独立サブドメイン）を採用**。`ikezu.gatowostudio.com` として、本家 gatowostudio.com とは
  別ビルド・別デプロイの独立アプリにする。草案の和風デザイン（現 `web/index.njk`＋`web/_includes/base.njk`）をそのまま生かす。
  （対案 A＝本家に `/tools/ikezu/` として同一ビルド統合、は不採用。広告配信が不調なら A への移行を再検討する。）
- **AdSense は既存承認を流用**：
  - パブリッシャー ID は本家と同じ **`ca-pub-3511287061760981`**。
  - **サブドメインに別審査は不要**。2023-03 以降 AdSense のサイト管理は**ルートドメイン単位**で、
    `gatowostudio.com` 承認済みなら配下サブドメインはそのまま広告配信できる（Google 公式ヘルプ確認済み）。
  - ルートの `gatowostudio.com/ads.txt` が継承されるため、**同一 pub ID なら ads.txt の追加作業も不要**。
  - ⚠️ **プロキシ転送（`/tools/x` → 200 rewrite → サブドメイン）は広告が表示されない**ので禁止。
    サブドメインのページに **AdSense スクリプトを直接埋める**こと。
  - 配信構成（詳細は `docs/decisions/0003-ad-display-strategy.md`）: **手動ユニットのみ**
    （結果直下・解説途中の記事内の 2 種。各枠は余白＋「広告」ラベル＋区切り線で分離）。
    **自動広告（Vignette/アンカー）は見送り**（AdSense はサブドメイン限定で ON にできず、本家を巻き込むため・2026-05-28）。
    ⚠️ **変換結果を広告で覆って閉じさせる「強制ポップアップ」は AdSense 規約違反（ポップアップ／強制インタラクション）→ 不採用**。
    コードは `web/public/ads.js` の `ADSENSE_ENABLED`（公開時 true）/`ADSENSE_UNITS`（手動ユニットの定義）で制御。
    広告を出すページは front matter に `ads: true` を付け、本文に `<div class="ad-zone" data-ad-unit="キー">` を置く。
  - **同意管理は Google 認定 CMP（AdSense「プライバシーとメッセージ」）に委譲**（2026-05-25 決定）。
    自作の Cookie 同意バナーは撤去済み。EEA/英国/スイスは Google が同意メッセージを自動表示する。
- プライバシーポリシーは `web/privacy.njk`（出力は `/privacy.html`）に作成済み。Cookie 同意は上記の CMP に委譲（自作バナーは撤去済み）。

## コーディング規約

- 依存は最小限。ブラウザで動くものは素の HTML/CSS/JS（クライアント側のフレームワーク・バンドラは入れない）。
  ビルドは Eleventy のテンプレート展開だけ（共通レイアウトと sitemap のため）。
- コンテンツページは**当面 10 ページ以下**、すべてオーナー確認後に公開（大量生成コンテンツ規約対策・2026-11-11 決定）。
  数え方: フレーズカードのシーン別ページ `/card/<scene>/` は対象外（`/card/` トップのみ 1 件。2026-12-22 決定・ADR-0004）。
- 新しいページの URL は **`/name/` 形式**（Eleventy 既定・permalink を書かない）。既存の `/privacy.html` は URL を変えない。
  ページを足したら `web/_data/nav.json` にリンクを足す（`label` は全言語分。フッターのサイト内ナビ）。front matter の項目は `base.njk` 冒頭を参照
- 1 回の変換 = 1 API コール（プリセット例文は 0 回）。無駄な多段呼び出しをしない。
- エラー時もユーザーには京都弁トーンのやわらかいメッセージを返す (世界観維持)。

## これからやること (詳細は SPEC.md)

1. [x] **中継関数を Netlify Functions 形式へ移植**（`netlify/functions/convert.mjs`）＋ `netlify.toml`。単体テストは `lib/` 配下（`npm test`）
2. [ ] **Netlify サイト作成＋サブドメイン公開**（`ikezu.gatowostudio.com` を Custom domains に追加、`ANTHROPIC_API_KEY` を環境変数に登録）
3. [x] **AdSense 手動ユニット設置**（`web/public/ads.js` が各ページの `.ad-zone[data-ad-unit]` へ差し込む）
4. [x] **プライバシーポリシー ＋ Cookie 同意バナー**（`web/privacy.njk`。同意管理は Google 認定 CMP に委譲・自作バナーは撤去）
5. [x] **OGP / SNS シェア対応**（`ikezu.gatowostudio.com` 用に差し替え済み）
6. [ ] コンテンツ拡充（任意・運用中のポリシー対策）。使い方・いけず文化のコラム・例文ギャラリー等で実質を持たせる
      ※サブドメインは別審査こそ不要だが、薄いページは運用中のポリシー措置対象になり得る

### 公開前に必要な手動設定（コード側は実装済み・値の投入待ち）
- `web/public/app.js` の `TURNSTILE_SITEKEY` ＋ Netlify env `TURNSTILE_SECRET`（bot 対策の本命・両方必須）
- `web/public/ads.js` の `ADSENSE_ENABLED=true` ＋ `ADSENSE_UNITS` の各 `slot`（手動ユニットID。空のユニットは出ない）。
  自動広告は**有効化しない**（ルートドメイン単位でしか ON にできず本家を巻き込む・ADR-0003 追記）
- ✅ `web/public/ogp.png`（1200×630）生成済み（`web/public/ogp.svg` ／ `docs/ogp-template.html` から再生成可）
- Anthropic Console の月間 spend limit ＋ 80% アラート
- AdSense「プライバシーとメッセージ」で Google 認定 CMP（GDPR メッセージ）を有効化（EEA 同意管理）

## 開発・デプロイ（Netlify）

- ローカル起動: `npm run dev`（= `netlify dev`。Eleventy の監視サーバー＋Functions を一体で起動）
- ビルド: `npm run build`（Eleventy: `web/` → `dist/`。Netlify もこれを実行する）
- 作業結果ログ: `docs/RESULT.md`（issue ごとのやったこと・未確認事項・公開後に GA で見る指標。新しいものを上に追記）。判断は `docs/decisions/` の ADR に書く
- テスト: `npm test`（Node 組込み `node:test`。関数の単体テスト＋ `tests/site.test.mjs` で生成サイトの不変条件を検証）
- 環境変数: `ANTHROPIC_API_KEY` をローカルは `.dev.vars` ではなく Netlify 流儀の `.env` / `netlify env` に、
  本番は Netlify サイトの環境変数に登録（`.gitignore` 済み）
- デプロイ: ikezu 用の Netlify サイトに GitHub 連携で push 自動デプロイ
- 公開ドメイン: Netlify の Custom domains で `ikezu.gatowostudio.com` を追加（SSL 自動発行）

## GitHub Actions実行時の調整（開発自動化・経路A、2026-12-21追加）

- Actions上ではブランチへのpushとPR作成が許可される。mainへのマージは人間の承認のみ
- 最終報告はPR本文に書く（やったこと・ゲート結果・未確認事項）
- 機械ゲートは `npm test` と `npm run build`。ゲートを通すためのテスト期待値変更・スキップ・判定線緩和は禁止
- `auto-monitor` ラベルのIssueは本番監視（monitor.yml、毎日06:17 JST）の自動起票。証拠（ステータス・時刻・実行URL）を起点に原因を特定する。修正が本番に反映され監視が2回連続正常になると自動クローズするので、クローズ操作は不要
- 同じゲート失敗で3回直らなければ止めてIssueに報告する。仕様の曖昧点も実装せず止めて質問を残す
- 参謀システムのagentsは `.claude/agents/`（reviewer・craftsman・devil）

## 参謀システム（W / R / C / D）— GitHub Actions実行時

実装担当はWorker（W）。Wは実装を終えたら、push前に参謀レビューを回す。
参謀は `.claude/agents/` の3件で、役割を混ぜない。観点の詳細は各定義ファイルが正本。

- **reviewer（軍師）**：正しく動くか。設計の一貫性・境界条件・エラーハンドリング・テスト可能性・テストの実効性。重要度は [CRITICAL] / [MAJOR] / [MINOR]
- **craftsman（職人）**：人間が長く保守できるか。可読性・DRY（既存の再発明検出）・コメント衛生・配置。重要度は [CRITICAL] / [MAJOR] / [MINOR]
- **devil（悪魔）**：方針は妥当か。前提・代替案・暗黙の仮定・YAGNI。重要度は [FUNDAMENTAL] / [STRUCTURAL] / [OBSERVATIONAL]。賛成意見は出さない

### 起動トリガ（diffの客観属性で決める。主観的な大小で省略しない）

- **reviewer**：ロジックを含むコードを1行でも追加/変更したら起動
- **craftsman**：上に加え、既存コードへの追記・既存名/既存ファイルの参照を伴うなら起動
- **devil**：新規ファイル作成・公開IF/シグネチャ変更・新規依存・データ構造変更・アーキテクチャ/モジュール構成に触れる変更のいずれかがあれば起動
- reviewer と craftsman は分離が前提。両方起動するときは必ず並列・別エージェントで回す
- **省略してよい**：純粋にコメント/ドキュメント文字列のみの編集、自動生成物の再生成など、コードロジックにも名前空間にも触れない変更に限る。省略した場合はPR本文にその事実と理由を必ず明記する
- ロジックか非ロジックかの判定に迷う場合は、必ず起動する側に倒す

### 回し方と収束条件

GitHub Actionsでは3ステップ分離で回す（Step1 実装+ゲート+ブランチpush → Step2 参謀レビュー → Step3 修正+再レビュー+PR作成）。

1. Step2で、起動トリガで決まった参謀を順に実行する。各参謀の定義ファイル（`.claude/agents/`）を読み、その役割でレビューする。サブエージェントのバックグラウンド起動は禁止（ヘッドレス実行では完了通知が届かず、ターン終了でセッションが終わるため。2026-12-21の検証で確認）
2. Step3で指摘を仕分ける。[CRITICAL] / [MAJOR] / [FUNDAMENTAL] は直す。[STRUCTURAL] はコストと効果を天秤にかけ合理的なら直す。[MINOR] / [OBSERVATIONAL] は直すか、残す理由をPR本文に書く
3. 修正後は起動した参謀の観点で再レビューする。往復は最大3回
4. **収束**：[CRITICAL] / [MAJOR] / [FUNDAMENTAL] がゼロになったらPRを作る。部分起動時は起動した者のラベルだけで判定する
5. **止める**：3回で収束しない場合、またはdevilの [FUNDAMENTAL] が方針そのものの再考を求める場合は、PRを作らずIssueに「何で止まったか・何が決まれば進めるか」をコメントして止める。人間の判断が要る点はWが勝手に決めない

### ゲートとの順序

- 参謀レビューの前に機械ゲート（このリポジトリでは `npm test` と `npm run build`）を通す。ゲートが赤い状態で参謀を回さない
- ゲートを通すためのテスト期待値変更・スキップ・削除・判定緩和は禁止。テスト自体が間違っている疑いがあれば直さず、Issueに理由をコメントして止める
- 同じゲート失敗で3回直らなければ止めてIssueに報告する

### PR本文の必須欄

PR本文には次を必ず書く。参謀の記録が無いPRは未完成とみなす。

```
## やったこと
（Issueの範囲で何を変えたか）

## 参謀レビュー記録
- 起動した参謀：（トリガ判定の根拠を1行。例：既存テンプレートへの追記のため reviewer・craftsman を起動、devil はトリガ外）
- reviewer：[CRITICAL] n件 / [MAJOR] n件 / [MINOR] n件（直したもの・残した理由）
- craftsman：同上
- devil：[FUNDAMENTAL] n件 / [STRUCTURAL] n件 / [OBSERVATIONAL] n件（同上。未起動なら「トリガ外のため未起動」）
- 往復回数：n回
（全省略の場合は「参謀レビュー省略：理由」をここに1行）

## ゲート結果
- `npm test`：pass / fail（件数）
- `npm run build`：成功 / 失敗

## 未確認事項
（なければ「なし」）
```

### 厳守事項（Actions実行時）

- ブランチへのpushとPR作成は許可される。mainへの直接push・マージは禁止（マージは人間の承認のみ）
- Issueに書かれた範囲だけを実装する。範囲外の改善・ついでの修正を混ぜない
- 仕様の曖昧点は実装せず、Issueに質問を残して止める
- 既に完了基準を満たしている場合は、重複する説明や節を増やさず、その旨をIssueにコメントして止める
- 秘密情報（APIキー・トークン）をコード・PR本文・コメントに書かない
