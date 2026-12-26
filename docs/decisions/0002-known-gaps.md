# ADR-0002: 既知の未解決事項（参謀レビューの積み残し）

- ステータス: 採用（TODO 台帳として運用）
- 日付: 2026-05-25
- 決定者: gatowo（ユーザー）

## コンテキスト

project-init の土台整備後、設計マイルストーンとして reviewer (R) と devil (D) の並列レビューを実施した。
その指摘のうち「実装着手時に必ず潰すべきもの」と「ユーザー判断待ちのもの」をここに台帳化する。
コード（`functions/api/convert.js`）のバグは、どのみち Netlify Functions へ移植する際に書き換えるため、
草案ファイルを今パッチせず、移植時の必須要件として本ファイルに記録する方針とした。

## 対応状況（2026-05-25 イテレーション1-2 で実装）

Netlify Function 移植（`netlify/functions/convert.mjs`）＋単体テスト（`convert.test.mjs`・17 件 pass）で実装済み:
- ✅ **A**: 空応答/`max_tokens` 途中切れ→502、`ikezu` 型検証、前置き文＋JSON の抽出、`console.error` ログ、純粋関数分割
- ✅ **D**: `netlify.toml`（publish=web / functions ディレクトリ）。ルートは関数の `config.path` で `/api/convert`
- ✅ レート制限の詐称ベクタ除去（`x-forwarded-for` をキーから排除）・メモリ上限・正直なコメントへ修正
- ✅ **B（配線）**: Turnstile をフロント（`web/index.html`）＋バック（`verifyTurnstile`）で E2E 配線。
  **sitekey ＋ secret の両設定で有効化**（片方だけだと正規ユーザーが弾かれるので注意）
- ✅ **C**: AdSense 手動ユニット（同意後に `#ad-zone` へロード）・`web/privacy.html`・Cookie 同意バナー・
  OGP 差し替えを実装（`ADSENSE_SLOT` / `web/ogp.png` / Turnstile キーは公開前の手動投入が必要）
  （2026-11-11 以降は `ADSENSE_UNITS` / `#ad-zone-*`。同意は CMP に委譲し自作バナーは撤去済み）
- ✅ ミルストーン2レビュー反映: プライバシーポリシーに外部送信（Google Fonts/Cloudflare/Anthropic）・越境移転・
  運営者を追記、`window.open` の noopener、広告ロード失敗時の枠畳み＋「広告」ラベル区切り、OGP 寸法/alt、aria 属性を修正
- 🔶 **コンテンツ拡充（TODO6）に着手**: いけず解説・「なぜ AI で変換するか」（独自価値）・変換例6件・FAQ・
  処世術としての位置づけを追加。「ぶぶ漬け」は逸話/落語由来と明示し事実性を修正。
  ※2026-05-27 に一旦「なぜ AI で〜」を削除する案を検討したが、差別化（語尾でなく意味の言い換え＝LLM必須）の言語化を残す判断で復元（ユーザー指示）。
  ⚠️ **ただし総量はまだ AdSense 実質性の合格ラインに未達**（devil [FUNDAMENTAL]）。
  継続: 例文ギャラリー 15〜20 件・コラム 800〜1200 字・別ページ化（`/examples.html`, `/about-ikezu.html`）を要検討。
  ⚠️ プリセット/例の一部に能力否定寄りの語があり「職場いじめツール」と見られる SNS リスク（devil [OBSERVATIONAL]）。トーン調整は要・事業判断。
- ✅ `web/ogp.png`（1200×630）をヘッドレス Chrome で生成（元データ `web/ogp.svg`・`docs/ogp-template.html`）。
- ✅ デプロイ手順書 `docs/deploy.md` を作成（Netlify サイト作成〜ドメイン〜環境変数〜AdSense〜公開前チェックリスト）。
- ✅ **Google Analytics 4 を導入（2026-05-27・issue #2）**: 基本タグ＋**Consent Mode v2**（EEA/英国/スイスは
  同意取得まで `denied`）を `web/ga.js` に集約し、各ページの `<head>` で `<script src="/ga.js">` 読み込み（2 巡目
  レビューで inline 複製→外部 1 ファイルに切り出し＝二重管理回避）。イベント計測（変換/コピー/シェア）は
  `web/app.js` の `trackEvent` に分離。本音テキストは送らない。測定ID は **ikezu 専用プロパティを新規作成**
  （本家 `G-TSGH0R4JHR` とは別・指標を混ぜない・ユーザー決定）。`privacy.html` のアクセス解析開示と外部送信テーブルを
  更新。残コンソール作業＝プロパティ作成・`GA_ID` 差し替え（`ga.js` 1 箇所）・参照元除外（`gatowostudio.com`）・
  CMP の Consent Mode 連携確認。詳細 E-8。
- 🔧 **公開前の値はダミーを投入済み**（2026-05-25 ユーザー指示）: `TURNSTILE_SITEKEY`=Cloudflare テスト用 sitekey、
  `ADSENSE_SLOT`=`0000000000`、`ADSENSE_ENABLED`=`false`。**本番公開前に実値へ差し替え＋ENABLED=true**。（公開時に実値投入済み。2026-11-11 以降は `web/public/ads.js` の `ADSENSE_UNITS`）
  機密（`ANTHROPIC_API_KEY`・Turnstile secret）は Netlify env／`.env` 側。**現状はまだ公開可能な状態ではない**。
- ✅ 旧草案 `functions/api/convert.js` は削除済み（2026-05-26 ユーザー承認）。SYSTEM_PROMPT は `lib/anthropic.mjs` を唯一の正とし、CLAUDE.md は参照に切替。

### 公開ゲート（厳守）
1. **Turnstile を本番で有効化**（フロント sitekey ＋ 関数 `TURNSTILE_SECRET`）= 本命の bot 防御。
2. **Anthropic spend limit ＋ 80% アラート**（コンソール・人手）。
3. ✅ レート制限／コスト天井を **Netlify Blobs ベースの IPごと＋全体日次キャップに置換済み**（下記「コストドレイン対策」参照）。`IKEZU_DAILY_CAP` は spend limit と整合する値（既定 250/日）にする。
4. **AdSense「プライバシーとメッセージ」で Google 認定 CMP を有効化**（コンソール操作）。自作バナーは撤去済み。
   EEA/英国/スイスの同意取得を Google に委譲する（E-7 で採用決定）。
5. ~~`ogp.png` の配置~~ ✅ 生成済み（`web/ogp.png`）。~~残: `ADSENSE_ENABLED=true` ＋ `ADSENSE_SLOT` の設定~~ ✅ 公開時に設定済み（2026-11-11 以降は `web/public/ads.js` の `ADSENSE_UNITS`）。

### コストドレイン対策（参謀2 セキュリティレビュー 2026-05-25 の結論）

reviewer + devil 一致の結論: **現状はコストドレインをほぼ防げず公開不可**（単一IP連打でも 20〜30 分で月 spend limit を焼き切る試算）。必須策は2つ。

- ✅ **(A) Turnstile を fail-closed 化**（実装済み）: `TURNSTILE_SECRET` 未設定なら 403。通すのはローカル開発だけ（下記「環境の判定」）。
  fail-open だった穴を塞いだ。**本番 sitekey/secret の実投入も必須**。
- ✅ **(B) グローバル・サーキットブレーカー（実装済み・2026-05-26／Netlify Blobs 採用）**: 状態を
  全インスタンス共有の Netlify Blobs に置く2層構成（`lib/ratelimit.mjs` の `evaluateIpWindow`／`evaluateDailyCap` ＋
  I/O ラッパ `ipRateLimited`／`checkDailyCap`）。
  - **IPごと**（`ip:<IP>`・既定 10分/10回・env `IKEZU_IP_MAX`・`IKEZU_IP_WINDOW_MIN`）＝公平性・素人連打よけ。429。
  - **全体日次キャップ**（`day:<UTC日付>`・既定 250回/日・env `IKEZU_DAILY_CAP`）＝**お金の天井**。
    Anthropic を呼ぶ直前に加算・判定し、超過で 503。IP ローテ・分散・バズでも必ず止まる。
  - 上限値の根拠: **spend limit ¥2,000/月 ≒ 6,600〜13,000 変換/月 ≒ 220〜440 変換/日**（1変換 ¥0.15〜0.3）。
    （2026-12-24 追記: 旧 Haiku 4.5 の単価での計算。Haiku 5.5 では 1 変換 約 0.02〜0.05 円で、現行値は CLAUDE.md の「コスト目安」。上限値の見直しは issue #37）
    日次キャップ 250/日 は spend limit より手前で先に効く水準。バズ時は env で一時的に引き上げる運用。
  - **競合対策（参謀レビュー反映・2026-05-26）**: Blobs に native atomic increment は無いが、
    **ETag 条件付き書き込み（`onlyIfMatch`／`onlyIfNew`）＋楽観ロックのリトライ**（`updateBlobJson`）で
    read-modify-write の lost-update（同時書き込みの数え漏れ）を防ぐ。
    - **2026-12-24 修正（issue #48）**: `@netlify/blobs` 10.7.8 の `setJSON` は条件を送信せず、この対策は働いていなかった。
      条件を送る `set` に JSON 文字列を渡す形に替えた。
    - **試行は 10 回まで**（以前は 5 回・待ち時間なし）。同じキーへの同時書き込みが 10 件までなら、全件を数えられる
      （412 で 1 回負けるたびに、相手の 1 件が書けているため）。通信の失敗で再送されると、多めに数えることがある。
      上限を超えた判定は読み直しても変わらないので、競合しても再試行しない（超えた後の回数は正確でなくてよい）。
    - **待ち時間**: 試行の間に乱数で待つ（上限 50ms から倍増・最大 1 秒）。1 つの記録につき合計で最長約 5.6 秒。
      1 回の変換は IP と日次の 2 つを順に書く。これとは別に、Blobs が 5xx を返す間はクライアントが 1 回の通信につき約 25 秒まで再送を続ける（以前から）。
    - **読み込みの応答に ETag が無いとき**（`netlify dev` の Blobs など）は、条件なしで書く。回数は増えるが、同時アクセスの数え漏れは防げない。
    - **数えられなかったときも通す（オーナー決定・2026-12-24）**: 次の 2 つでは、最後に読めた値で判定し、その 1 回は数えない。
      どちらも関数のログに警告が出る（文言は `docs/daily-cap-monitoring.md`）。下の fail-CLOSED が働くのは、読み取りの失敗と、通信そのものの失敗のとき。
      - 10 回試しても競合で書けない。
      - 競合（412）以外の理由で書き込みが拒否された（403・500 など）。条件付きの `set` はこれを成功として返すので、応答に ETag が無いことで見分ける（本番の応答では未確認）。
  - **fail 挙動を層別に分離（参謀レビュー反映）**: 日次キャップ（お金の天井）は Blobs 障害時 **fail-CLOSED**
    （支出保護を最優先する方針と整合。通すのはローカル開発だけ＝下記「環境の判定」）。IPごと（公平性目的）は **fail-open**（正規ユーザーを巻き込まない）。
    障害で止めたときは、上限到達とは別の案内を返す（識別子 `unavailable` の 503。API キー未設定も同じ・issue #56。すぐ直り得るのに「また明日」と帰さないため・issue #52）。
    設定の不備など長引く障害でも同じ案内になり、直るかは人が気づくかどうかによる。
  - **IPv6 は先頭4グループ（≒/64）に丸めてキー化**（`ipBucket`）。完全アドレスだと 1 ユーザーが /64 内に
    無限のアドレスを持てて IP 制限が無意味化するため。
  - **日次リセットは JST 0時**（`jstDateKey`）。UTC（≒9時 JST）だと日本の夜ピークで枯れやすいため修正。
  - **env は安全パース**（`envInt`）: 不正値・負値は警告して既定値、`0` は有効（緊急全停止スイッチ）。
  - ゲート順は「安価なローカル検証（method/origin/入力）→ Blobs/外部 I/O」に整列（無駄な Blobs 書込みを削減）。
  - 採用理由: 同一基盤で完結・追加課金なし・口座不要。`@netlify/blobs` 依存は**関数のみ**で、
    フロントは素の HTML/JS のまま（依存ゼロ方針はフロントに適用）。単体テストは store 注入＋動的 import で依存解決不要に保った（27 件 pass。本物のクライアントを使う結合テストは依存が要る）。
  - 残トレードオフ: ① CAS 試行回数の上限超の極端な競合時と、書き込みを拒否されたときは、数えずに通す（オーナー決定・実害は spend limit が backstop）。
    ② ~~IPキーは時間経過で増える（将来クリーンアップ余地）~~ ✅ 定期実行の関数で消す（下記「IP の記録の掃除」・issue #44）。
    ③ Turnstile は使い捨てトークンだが攻撃者は新規トークンを都度取得可能＝「本命防御」は過信しない（下記 残論点参照）。
- ✅ **環境の判定（issue #43・2026-12-24 オーナー決定）**: 鍵なし・Blobs 障害でも変換を通すのは、関数の第2引数の
  `context.deploy.context` が `dev`（netlify dev）のときだけ。本番・プレビュー・値が不明なときは止める。
  - **きっかけ**: 以前は `process.env.CONTEXT === "production"` のときだけ止めていた。`CONTEXT` は Netlify のビルド用の変数で、
    公式文書の「関数の実行時に使える変数」に無い。本番で空なら、どちらの安全装置も通す側に進む。
  - **前提**: この値はランタイムが要求ヘッダ `x-nf-deploy-context` から作る（`@netlify/serverless-functions-api` 2.33.0 の実装）。
    外から付けた値を Netlify の入口が捨てることを前提にしている。2026-12-24 に本番で 1 回、このヘッダを `dev` にした GET を送り、
    `production` のままだった。Netlify の動作に依存し、このリポジトリのテストでは守れない。記録は `docs/RESULT.md` の issue #43。
  - **プレビューも止める理由**: URL が公開され得る。許可オリジンに無いので画面からの変換は元から 403 で、通す利点がほぼ無い。
- ✅ **IP の記録の掃除（issue #44・2026-12-24 オーナー決定）**: 定期実行の関数 `cleanup-ip-records.mjs` が 1 日 1 回、
  最後の利用からレート制限の枠（既定 10 分）を過ぎた `ip:` の記録を消す。`day:`（日次カウンタ）は消さない。
  - **きっかけ**: 記録を消す処理が無く、プライバシーポリシーの「数分〜1日程度」と食い違っていた。
  - **基準を枠の長さにした理由**: 枠内の記録を消すと連打の制限が効かなくなり、枠を過ぎた記録は判定に使わない。
    `IKEZU_IP_WINDOW_MIN` を延ばすと保持時間も延びる。
  - **残る時間の上限（オーナー決定）**: 毎回完了していれば最長で約 24 時間 10 分（実行間隔＋枠）、1 回失敗すると約 48 時間。
    この範囲をポリシーの「1日程度」とみなし、1 日 1 回のままにする。1 時間に 1 回（最長約 1 時間 10 分）は不採用。
    失敗や時間切れが続く間は 1 回ごとに約 24 時間延びる。止まったことを知らせる監視は無いので、関数のログで確かめる（`docs/deploy.md` §6）。
    ログは約 1 日で消える前提なので、確かめられるのは直近の回だけと考える。結果を保存先に残す案は不採用（オーナー決定・2026-12-26・issue #59）。
  - **件数が多い・失敗したとき**: 定期実行の時間制限の手前で切り上げ、残りは次回に消す。応答の遅い 1 件は失敗に数えて先へ進む。
    利用時刻を読み取れない壊れた記録は消す（制限にも使えず、残すと消す機会が無い）。
  - **利用者の書き込みと重なったとき**: 読んでから消すまでの間の利用は数え漏れる（Blobs に条件付きの削除が無い）。
    対象は枠を過ぎた IP だけなので、制限は次の利用から数え直しになるだけ。お金の天井（日次キャップ）には影響しない。
  - **不採用**: Netlify の関数向け回数制限への置き換え（オーナー決定）。
- 補助（実装予定）: 上流 429/529 受信時の短期クールダウン（ブレーカーに相乗り）。
- Anthropic spend limit＋80%アラートは「最後の堤防」。集計遅延・枯渇停止があり**単独では不十分**。
- 注: Origin チェック・`busy` フラグは**コストドレイン防御として数えない**（偽装/フロント限定で無力）。
  旧インメモリ rate limit は分散環境で無効だったため Blobs 版へ置換済み。

#### 残る FUNDAMENTAL 論点（参謀 devil・2026-05-26／要ユーザー判断・自走で方針変更しない）

1. **日次キャップは「安価な恒久 DoS」の的になり得る**。攻撃者は 1日 250 回 POST するだけで変換機能を
   無料で止め続けられる（503）。ただし静的ページ＋AdSense は 503 でも表示されるため「収益ゼロ恒久化」は
   devil の過大評価（ページと広告は出る）。とはいえ機能が死ねば離脱は進む。緩和の選択肢:
   (a) 現状受容（spend limit が損失上限、攻撃は運用で検知）/ (b) 超過時も結果欄だけ「店じまい」にしページ＋広告は維持（実装済みの挙動に近い）/ (c) 日次キャップを上げ、異常検知＋強 Turnstile に倒す。
2. **「Turnstile が bot 防御の本命」は過信しない**。トークンは Cloudflare 側で使い捨て（再利用は拒否）だが、
   攻撃者はヘッドレス／解法サービスで**都度新規トークンを取得可能**。Turnstile は手間を上げるが硬い壁ではない。
   実質の最終的なコスト天井は「日次キャップ＋spend limit」と認識する。
3. **fail-closed の是非**（日次キャップ）。支出保護優先で fail-closed にしたが、Blobs 障害時は変換が一時停止する。
   可用性を優先するなら fail-open に戻す選択もある（その場合 Blobs 障害中は spend limit のみが頼り）。

### 構造リファクタリング（2026-05-26・保守性向上）

`convert.mjs`（342行）を責務ごとに分割し、ハンドラを薄くした。フロント `index.html` も CSS/JS を分離（ビルド不要のまま）。
- バックエンド: `netlify/functions/lib/{anthropic,ratelimit,security,validation}.mjs` ＋ 薄い `convert.mjs`。テストは各モジュール隣＋ハンドラ結合テスト（`lib/handler.test.mjs`）。計36件 pass。
- フロント: `web/{index.html,styles.css,app.js}`。公開前に差し替える設定（TURNSTILE/ADSENSE）は `app.js` 冒頭の「公開前に差し替える設定」ブロックに集約。
- 参謀レビュー反映: 全テストを `lib/` 配下に集約（top-level 関数でなく import グラフ外＝デプロイ対象外）、`parseIkezuResponse` に失敗 `reason` を付与、502メッセージ3種を維持（挙動不変）、ハンドラ結合テスト追加、`security.mjs` を純粋/IO でセクション化。

#### 参謀 devil が挙げた要ユーザー判断の積み残し → ✅ 解決（2026-05-26）

1. ✅ **死蔵ファイル `functions/api/convert.js` を削除**（殿承認）。本番にもテストにも不使用で誤認リスクのみだったため除去。`functions/` ディレクトリごと削除。
2. ✅ **`SYSTEM_PROMPT` は `lib/anthropic.mjs` を唯一の正に一本化**（殿承認）。CLAUDE.md は全文転記をやめ「実体はコード／全文は転記しない」と参照に切替。残る実体は コード1箇所のみ（死蔵ファイル削除で重複も解消）。

## A. 中継関数の移植時に必ず直す（reviewer 指摘）

移植先 `netlify/functions/convert.js` を作る際、以下を満たすこと。

- **[CRITICAL] 空応答／途中切れを 200 で返さない。** Anthropic が 200＋空 `content`、または
  `stop_reason: "max_tokens"` で途中切れすると、現コードは `JSON.parse("")` 失敗 → `{ikezu:""}` を
  200 で返す。空文字・パース失敗は明示的に 502（京都弁メッセージ）にする。`max_tokens:300` は
  JSON ラッパ込みで日本語長文だと切れ得るので、出力検証を必ず入れる。
- **[MAJOR] `parsed.ikezu` の型検証。** `typeof parsed.ikezu === "string"` を確認。オブジェクト／配列が
  来たら弾く（フロントで `[object Object]` 表示を防ぐ）。
- **[MAJOR] Anthropic のステータス／本文をログに残す。** 401（キー誤り）/429（レート）/529（過負荷）を
  一律 502 に潰さず、`console.error` で `r.status` を記録。ユーザー向け表示は京都弁のまま。
  → 2026-12-25（issue #58）: 残すのは番号と `error.type` だけにした。本文の `message` は、入力文などを含み得るので書かない。
- **[MAJOR] 純粋関数に分割してテスト可能化。** `validateInput(text)` / `buildAnthropicBody(text)` /
  `parseIkezuResponse(rawText)` を I/O から切り出し、最も壊れやすい「LLM 出力パース」を単体テストする。
- **[MINOR] `body.text` の型チェック**（`typeof === "string"` 先行）、**メソッド/CORS の明示拒否**。

## B. 本番公開の必須ゲート（reviewer [MAJOR] ＋ devil [FUNDAMENTAL]）

- **レート制限を「やること」から「公開ブロッカー」に格上げ。** 現状コードの保護は 200 文字＋空チェックのみ。
  認証なし公開 POST なので、ループで叩けば spend limit を数時間で枯渇＝**バズの最中に落ちる**。
  Netlify では Cloudflare のレート制限ルールは使えないため、(a) 前段に Cloudflare を DNS/プロキシで置く、
  (b) Turnstile をフロントに入れ関数でトークン検証、のいずれか。依存最小方針とは (b) が両立しやすい。
- **Origin/Referer チェック。** 他サイトからの無断埋め込みで課金を食われるのを防ぐ。
- **spend limit は最後の堤防であって防御ではない。** 80% 到達アラートを必ず設定。

## C. フロント雛形を決定事項に合わせる（reviewer 指摘） — ✅ 解決済み（現在は `web/index.njk`＋`web/_includes/base.njk`）

- `web/index.html` L14-15 の AdSense コメントが**旧前提（自動広告・`ca-pub-XXXX`）**のまま。
  決定は「手動ユニット・`ca-pub-3511287061760981` 直挿し・結果カードから離す」。雛形を差し替える。
- `og:url` 欠落、`og:image` が `https://example.com/ogp.png` のダミー。シェア最重要設計に対し未整備。
  `ikezu.gatowostudio.com` 用に差し替え＋カード画像を用意。

## D. デプロイ設定の具体化（reviewer 指摘）

- **`netlify.toml` 不在。** 本家のもの（publish=dist / Astro build）は流用不可。
  ikezu 用に publish ディレクトリ（`web`）、functions ディレクトリ、`/api/convert` → 関数への
  rewrite を定義する。これが無いと `npx netlify dev` が動かない。

## E. ユーザー判断待ち（devil [FUNDAMENTAL]/[STRUCTURAL]） — 自走で変更しない

CLAUDE.md の方針に従い、以下は W が独断で方針変更せず、ユーザー判断を仰ぐ。判断結果が出たら
本 ADR を更新し、必要なら ADR-0001 を改訂・置き換える。

1. **[FUNDAMENTAL] 収益の定義。** → ✅ **解決（2026-05-25）: AdSense 収益事業として進める**。
   コスト試算（Haiku 4.5 = 入力 $1 / 出力 $5 per 1M tok、`max_tokens 300`＋prompt caching）の結果、
   **1 変換 ≈ 0.2〜0.3 円**（2026-12-24 以降の単価は CLAUDE.md の「コスト目安」）で、通常利用（1 訪問 1 変換＋広告閲覧）なら即赤字ではなく均衡〜微黒。
   赤字化の主因は Haiku の素コストではなく「レート制限なしの悪用」と「1PV で多数変換」。
   対策として **spend limit（月 1,000〜2,000 円・80% アラート）＋レート制限を公開必須ゲート**にし、
   損失の上限を固定する。
   （旧記載）devil の試算では、無料 LLM 変換＋シェア前提だと「変換コストは積み上がるのに
   広告表示はシェア閲覧者に届かない＝バズるほど赤字」の構造。定義次第で A/B も pub ID 戦略も変わる。
2. **[FUNDAMENTAL] 同一 pub ID の巻き添えリスク。** AdSense 措置はルートドメイン単位で効き得るため、
   「嫌味生成器」がポリシー措置を受けると本家の収益まで巻き添えになり得る。省力化（同一 pub ID）と
   隔離（別 pub ID/別サイト）はトレードオフ。ADR-0001 はこの裏面を未評価。
3. **[FUNDAMENTAL] コンテンツ／ブランドのポリシー適合。** 特定個人攻撃を想起させるプリセット
   （「あなたは口だけですね」等）と、対人攻撃用途のシェア拡散は、AdSense ハラスメントポリシーおよび
   Anthropic 使用ポリシーに抵触し得る。出力モデレーション層が現状ゼロ。
4. **[STRUCTURAL] A vs B の再検討。** B 採用の主動機「和風デザイン維持」は、Astro の `.astro` に素の
   HTML/CSS/JS を scoped で載せれば A でも両立可能（＝「デザイン維持には B が必要」は偽の二者択一）。
   薄いページの運用ポリシーリスクは B（独立 1 枚）の方が高い。
5. **[OBSERVATIONAL] 「不調なら A へ移行」は、却下したはずの選択肢 C（試作→移植）の後出し**。一貫性に留意。
6. **[STRUCTURAL] 「LLM 必須＝参入障壁」は逆。** 汎用 LLM で代替可能＝コモディティ。差別化は few-shot の
   質・トーンの一貫性・文化的正確さにしかない。システムプロンプト全文を CLAUDE.md に公開している点は
   資産の自己開示でもある（公開リポジトリにする場合は要検討）。
7. **[FUNDAMENTAL] AdSense 同意管理（CMP）** → ✅ **解決（2026-05-25）: (a) Google 認定 CMP を採用**。
   自作 Cookie バナーは撤去し、AdSense「プライバシーとメッセージ」で GDPR メッセージを有効化する（コンソール操作・公開ゲート）。以下は判断の経緯。
   2024年〜、EEA/英国/スイス向けは **Google 認定 CMP＋IAB TCF v2.2** が必須。
   現状の自作 localStorage バナーはこれを満たさず、拒否導線も無い（GDPR 上は強制同意で無効化の恐れ）。選択肢:
   - (a) AdSense 管理画面の「**プライバシーとメッセージ（Funding Choices）**」で認定 CMP を有効化＝正攻法。
     拒否導線も自動で付き、TC String を生成する。自作バナーは撤去または役割再定義。
   - (b) **日本向けのみと割り切り**、EEA では広告制限を許容する旨を明文化（外部送信規律の通知は (a)(b) いずれでも必要）。
   同一 pub ID のため**本家アカウントを巻き込む**論点（E-2）とも直結。公開ゲート 4。
8. **[FUNDAMENTAL] GA の EEA 同意（参謀 devil・2026-05-27・issue #2）** → ✅ **解決: Consent Mode v2 を配線**。
   devil 指摘: 「AdSense CMP に委譲」は GA には自動適用されない。CMP は `ad_storage` を管理するが GA の
   `analytics_storage` は別シグナルで、ページ側に `gtag('consent','default', ...)` が無いと EEA で同意前に GA が
   収集する（本家 `BaseLayout.astro` も同じ穴＝未配線だが「本家がやっているから」は理由にならない）。
   選択肢 A（head 直貼り＋Consent Mode v2）/ B（app.js 維持＋同意配線）/ C（本家踏襲・リスク受容）を提示し、
   **ユーザーは A を選択**。基本タグを `<head>`（実体は `web/ga.js`）へ移し、EEA/英国/スイスを `denied` 既定にして
   CMP の `update` に連動させた。副次効果として `ad_storage` も EEA 既定 `denied` になり AdSense の EEA 配信も同意連動（推奨挙動）。
   - **2 巡目 devil [FUNDAMENTAL]: 「CMP が consent を update する保証が無い」**。consent default を宣言しても、
     EEA で同意後に計測されるには CMP が gtag に `consent update` を打つ連携が要る。連携が OFF だと「EEA で同意しても
     GA 計測ゼロ」になり、前回の「過剰収集」リスクが逆向き（収集ゼロ）に振れる。→ コード方針は変えず、**公開前の実機
     検証を必須ゲート化**（`docs/deploy.md` §5-4・§7）。「未同意=計測なし(正常)」と「同意後も計測なし(連携異常)」を文書で区別。
   - **2 巡目 devil [STRUCTURAL]: inline 複製は二重管理**（CLAUDE.md が他所で徹底する原則に反する）→ `web/ga.js`
     に切り出し、各ページは `<script src="/ga.js">` の 1 行・`GA_ID` も 1 箇所に。新規ページ追加時の同期漏れリスクを構造的に低減。
   - **2 巡目 devil [STRUCTURAL]: region 列挙 vs 全世界 denied** → **列挙を維持**。全世界 denied だと主対象の日本が
     同意フリクションなしでは計測できず導入目的に反するため。EEA(EU27+IS/LI/NO)+GB+CH の 32 コードは意図的選択として `ga.js` に明記。
   - **2 巡目 devil [OBSERVATIONAL]: `wait_for_update:500`** → 値は標準で維持。待機超過時に初回 ping が `denied` で
     飛び得る（EEA 初回計測がやや欠ける）既知の劣化として `ga.js` に明記・許容。
   - 関連の積み残し（コンソール作業・忘れると無症状）: ① `GA_ID` を `ga.js` で差し替え、② 参照元除外に
     `gatowostudio.com`、③ CMP の Consent Mode 連携確認。`docs/deploy.md` の公開ゲートに追記済み。
   - 見送り（YAGNI・最終報告に明記）: イベントのパラメータ化（悪用検知用の回数分布）、イベント名の定数化（3 箇所）。
