# デプロイ手順書（Netlify / ikezu.gatowostudio.com）

本家 gatowostudio.com とは**別サイト**として、同じ Netlify アカウントに作る。
リポジトリ構成（build=`npm run build` / publish=`dist` / functions=`netlify/functions`）は `netlify.toml` に定義済み。

## 0. 公開前チェックリスト（すべて満たすまで本番公開しない）

- [ ] Netlify サイト作成・リポジトリ連携
- [ ] 環境変数 `ANTHROPIC_API_KEY` を登録（**必須**）
- [ ] AdSense「プライバシーとメッセージ」で **CMP（GDPR メッセージ）有効化**
- [ ] AdSense **自動広告はオンにしない**（ルートドメイン単位でしか設定できず本家を巻き込む・ADR-0003 追記）
- [ ] 広告ユニット作成 → `web/public/ads.js` の `ADSENSE_UNITS` の `slot` に設定し `ADSENSE_ENABLED=true`
- [ ] **GA4**: ikezu 専用プロパティ＋ウェブデータストリームを作成 → 測定ID(G-…)を `web/public/ga.js` の `GA_ID`（1 箇所）に差し替え（未差し替えだと GA は起動しない＝UI 上は無症状なので要確認）
- [ ] GA4: 参照元除外リストに `gatowostudio.com` を追加（本家からの流入を自己参照にしない）
- [ ] GA4: **CMP が gtag に consent を update する連携を確認**（EEA で同意後に計測されるかは CMP 側設定依存。Google 認定 CMP なら通常自動だが、§5-4・§7 で実機検証）
- [ ] Cloudflare Turnstile 登録 → `TURNSTILE_SITEKEY`（フロント）＋ `TURNSTILE_SECRET`（Netlify env）
- [ ] `web/public/ogp.png`（1200×630）を配置（`web/public/ogp.svg` / `docs/ogp-template.html` から生成）
- [ ] Anthropic Console で月間 spend limit ＋ 80% アラート
- [ ] カスタムドメイン `ikezu.gatowostudio.com` 追加・SSL 発行

## 1. Netlify サイト作成

- 推奨: GitHub にリポジトリを作成 → Netlify で「Add new site → Import an existing project」で連携（main プッシュ自動デプロイ）。
- 手動でも可: プロジェクト直下で `npx netlify deploy`（初回 `npx netlify init`）。
- ビルド設定は `netlify.toml` が持つ（build=`npm run build`（Eleventy）/ publish=`dist` / functions=`netlify/functions`）。追加設定は不要。
  - `netlify.toml` の設定は管理画面の Build settings より優先される。ただし管理画面の **Base directory** は空（リポジトリ直下）にしておく。
  - 環境変数に **`NODE_ENV=production` を設定しない**（devDependencies の Eleventy が入らず `eleventy: not found` でビルド失敗する）。
  - Node は `netlify.toml` の `NODE_VERSION` で固定。関数の実行も、既定ではビルドと同じ版になる（出典と例外は ADR-0004 の注記）。
    版を変えるときは `gate.yml` と `package.json` の `engines` もそろえる（ずれると `tests/node-version.test.mjs` が落ちる）。
  - ビルドは `npm test && npm run build`。テストが落ちるとデプロイされず、直前のデプロイが公開されたまま。
    テストは `tests/test-env.mjs` で本番の環境変数（`ANTHROPIC_API_KEY`・`TURNSTILE_SECRET`・`IKEZU_*`・Blobs の接続情報など）を消してから動く
    （運用で変えた上限値でテストが落ちる・本番の日次カウンタを書き換える、を防ぐ）。
  - 秘密の環境変数のスコープを Functions のみにするのは**見送り**（2026-11-24・issue #24）。Specific scopes は Netlify の有料プラン限定で、
    無料プランでは `ANTHROPIC_API_KEY`・`TURNSTILE_SECRET` がビルドにも渡る。懸念は「ビルド中に動く第三者のコード（npm 依存）が秘密を読む」こと。
    許容した理由:
    - ビルドで動く依存は `package.json` の少数に限られ、lockfile で固定している
    - テストは上記のとおり両変数を消してから動く
    - 漏えいしても損失は Anthropic の spend limit で上限がある

    有料プランへ移ったら、各環境変数の Scopes で Builds のチェックを外す。
  - 緊急時にテストの不具合でデプロイできない場合は、`netlify.toml` の `command` を一時的に `npm run build` に変えて push し、
    テストを直したら元に戻す（`netlify.toml` は管理画面の設定より優先されるので、管理画面での上書きは効かない）。
  - 公開ディレクトリやレイアウトを大きく変えるときは、ブランチを push して **Deploy Preview** で `/`・`/privacy.html`・存在しないパス（404）・
    `/sitemap.xml`・`/robots.txt`・`/ogp.png` を確認してから main に入れる。変換はプレビューでは使えない
    （許可オリジンに無いので 403）ので、`npm run dev` で確認する。
  - ローカルの `npm run dev` は Eleventy をポート 8080 で起動する。8080 が使用中だと Eleventy は別ポートへ逃げ、netlify dev が待ち続けるので、8080 を空けてから起動する。

## 2. 環境変数（Site settings → Environment variables）

| 変数 | 必須 | 用途 |
|---|---|---|
| `ANTHROPIC_API_KEY` | 必須 | Claude API キー（サーバ専用・絶対に公開しない） |
| `TURNSTILE_SECRET` | **本番必須** | Turnstile 検証。**未設定だと変換は 403（fail-closed・`npm run dev` だけは検証を省いて通す）**。コストドレイン対策の入口 |
| `IKEZU_DAILY_CAP` | 任意 | 全体の1日あたり変換上限（既定 250）。spend limit と整合させる。バズ時に一時的に上げる |
| `IKEZU_IP_MAX` | 任意 | 1IP あたりの上限回数（既定 10） |
| `IKEZU_IP_WINDOW_MIN` | 任意 | 上記 IP 上限のウィンドウ分数（既定 10 分）。延ばすと IP の記録の保持時間も延びるので、プライバシーポリシーの「数分〜1日程度」に収める |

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
2. **自動広告はオンにしない**（ルートドメイン単位でしか設定できず、本家 gatowostudio.com にも出てしまう・ADR-0003 追記）。
3. **広告 → 広告ユニット** で手動ユニット（ディスプレイ／記事内）を **ikezu 専用に**作成 → スロットIDを取得。
   - `web/public/ads.js` の `ADSENSE_UNITS` の該当ユニットの `slot` に貼り、`ADSENSE_ENABLED` を `true` に。
4. ※ ads.txt は本家ルート `gatowostudio.com/ads.txt`（同一 pub ID）が継承するので追加不要。

## 5. Google Analytics（GA4）

基本タグ＋Consent Mode v2 は `web/public/ga.js`（各ページの `<head>` で `<script src="/ga.js">` 読み込み）に実装済み。イベント計測（変換/コピー/シェア）は `web/public/app.js` の `trackEvent`。設定するのは測定IDとコンソール側のみ。

1. **専用プロパティを作成**: GA 管理画面 → 管理 → プロパティを作成（ikezu 用）→ ウェブデータストリームを追加（URL=`https://ikezu.gatowostudio.com`）→ 測定ID `G-XXXXXXXXXX` を取得。
   - 本家 gatowostudio.com（`G-TSGH0R4JHR`）とは**別プロパティ**にし、指標を混ぜない。
2. **測定IDを差し替え**: `web/public/ga.js` の `var GA_ID = "G-XXXXXXXXXX"` を取得した実IDに（**1 箇所のみ**）。プレースホルダ（`G-XXXXXXXXXX`）のままなら GA は起動しない。
3. **参照元除外**: GA4 管理 → データストリーム → タグ設定 → 「除外する参照のリスト」に `gatowostudio.com` を追加（同一ルートドメインの本家からの回遊が自己参照／別セッション扱いになるのを防ぐ）。
4. **同意（Consent Mode v2）**: EEA/英国/スイスは `ga.js` の `gtag('consent','default',{... 'denied', region:[...] })` で同意取得まで抑制。それ以外（日本含む）は同意なしで計測。
   - ⚠️ **EEA で「同意後」に計測されるには、CMP が gtag に対し `consent update` を打つ必要がある**。これは AdSense「プライバシーとメッセージ」の Google 認定 CMP が gtag 連携（Consent Mode）に対応・有効化されている場合に自動で行われる。**連携が無い／OFF だと、EEA は同意してもGA計測がゼロになる**（区別: 「EEA で未同意なら計測されない」は正常／「EEA で同意しても計測されない」は連携未設定の異常）。公開前に §7 で実機検証する。
   - ⚠️ この consent default は `ad_storage` も `denied`（EEA）にするため、**AdSense の EEA 配信も CMP 同意に連動**する（Consent Mode v2 として整合・推奨挙動。同意前/拒否時も非パーソナライズ広告は配信され得る）。

## 6. コスト・暴走対策

- **レート制限／日次キャップは実装済み**（Netlify Blobs）。IPごと 10分/10回 ＋ 全体日次 `IKEZU_DAILY_CAP`（既定 250/日）。
  超過時はそれぞれ 429／503 を返し Anthropic を呼ばない（＝課金ゼロ）。`IKEZU_DAILY_CAP` は spend limit と整合させる。
- 古い IP の記録は、定期実行の関数 `cleanup-ip-records` が消す（ADR-0002「IP の記録の掃除」）。動いたかは
  Netlify ダッシュボード → Logs → Functions → `cleanup-ip-records` の件数で確認する。`失敗 0 件・完了` なら、実行開始の時点で枠を過ぎていた記録は残っていない。
  Blobs の画面や `netlify blobs:list` は IP アドレスがそのまま表示されるので、確認には使わない。
  - 毎日 日本時間 3:00 に動く（時刻の正本は `cleanup-ip-records.mjs` の `schedule`）。ログ画面は初めリアルタイム表示なので、期間で `Last day` を選び、**直近の回**の `[cleanup]` の行を見る。
  - `失敗 0 件・完了` 以外は、掃除が終わっていない（`失敗 0 件` でも、時間切れや一覧の取得の失敗で終わることがある）。エラーの種類が分かるときは、同じ行の末尾に出る。
    3:00 ごろの行が無ければ、動かなかったか途中で落ちた疑いがあるので、Netlify が出す例外や時間切れの行を見る。
  - 直近より前の回の結果は、後から確かめられないものと考える。結果は関数のログにしか出ず、下のとおり約 1 日で消える前提のため。
- **関数のログ（`convert`・`cleanup-ip-records` とも）は約 1 日で消える前提で、異常に気づいたらすぐ、遅くともその日のうちに見る。**
  Netlify の公式文書の「少なくとも 24 時間」を、無料プランの前提で当てはめた値。今の契約での実際の期間は未確認（正本は `docs/daily-cap-monitoring.md` の 1）。
- Anthropic Console → 月間 spend limit を設定（初期 1,000〜2,000 円）＋ 80% 到達アラート（**最後の堤防**）。
- 公開直後はトラフィックと使用量を観察。異常があれば `IKEZU_DAILY_CAP` を絞る／`ADSENSE_ENABLED=false`／サイト一時停止。

## 7. 公開後の動作確認

- `https://ikezu.gatowostudio.com/` 表示、変換が動く（`/api/convert` が 200）。
- 広告: `ADSENSE_UNITS` で slot を設定した手動ユニット（結果直下・記事内）の表示。
- OGP: X / Facebook のカードバリデータで `ogp.png` が出るか。
- Turnstile: secret 設定時、変換にトークン検証がかかるか。
- GA4: リアルタイムレポートに自分のアクセスが出るか。変換すると `convert` イベント（例文ボタンは `convert_preset`）、コピー/シェアで `copy_ikezu`/`share` イベント、「コピー」の後に出る「本音とリンクも付けてコピー」で `copy_with_link` イベントが記録されるか（EEA 以外なら同意なしで即計測）。
- GA4（EEA）: VPN 等で EEA から接続し、**CMP の同意を「許可」した後**にリアルタイムへ出るか確認（出なければ CMP の Consent Mode 連携が未設定＝§5-4 の異常ケース）。

## ロールバック

- Netlify の Deploys から以前のデプロイを選んで「Publish deploy」で戻せる。
  ⚠️ 戻した後は、その後の push が自動で本番に出るかを Deploys 画面の表示で確認する（自動公開が止まっている場合は手動で再開する）。
  ⚠️ issue #44 より前のデプロイに戻すと、古い IP の記録を消す関数も無くなり、記録がまたたまる。早めに #44 以降へ戻す。
- 緊急時は `web/public/ads.js` の `ADSENSE_ENABLED=false` に戻す／環境変数を外す／サイトを Unpublish。
