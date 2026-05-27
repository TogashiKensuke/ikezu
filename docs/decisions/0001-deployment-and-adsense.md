# ADR-0001: デプロイ構成と AdSense 配信方針

- ステータス: 採用
- 日付: 2026-05-25
- 決定者: gatowo（ユーザー）

## コンテキスト

いけず変換所は、標準語の本音を京都弁の「いけず」に変換する単機能 Web ツール。収益は
AdSense で、SNS バズによる流入を前提にする。草案は「独立した Cloudflare Pages アプリ＋
新規 AdSense サイト追加」を前提にしていた。

一方、ユーザーは既存サイト **gatowostudio.com**（`C:\Dev\gatowo-studio`）を運用している:

- Astro 4.5（SSR）＋ React、**Netlify** ホスティング、main プッシュで自動デプロイ
- **AdSense は承認済み**（`ca-pub-3511287061760981`、ルートに `ads.txt` 設置済み）
- `/tools/` 配下にツールを**同一ビルドで**載せる仕組みが既にある（Solotask が実例）
- CookieConsent / Advertisement / privacy-policy 等の再利用資産あり

この事実により、いけず変換所を「どこに・どう載せるか」を再検討する必要が生じた。

## 検討した選択肢

1. **A: gatowo-studio に統合**（`gatowostudio.com/tools/ikezu/`、同一ビルド）
   - 長所: AdSense 承認済み・consent/privacy/デプロイを丸ごと再利用。同一ビルドなので広告が確実に出る。
   - 短所: 草案の和風デザインを Tailwind/React + BaseLayout に**移植**する手間。本家ビルドに結合する。

2. **B: 独立サブドメイン**（`ikezu.gatowostudio.com`、別ビルド・別デプロイ）
   - 長所: 草案の完成度の高い和風デザインを**そのまま生かせる**。独立して身軽に運用・実験できる。
   - 短所: consent/privacy/広告設定を再構築。Netlify サイトが2本になる。

3. **C: 独立で試作 → 後で A に移植**
   - 長所: 変換 UX を素早く検証してから統合できる。
   - 短所: 全体の手間が最大（二度手間）。

### AdSense サブドメインの正確な事実（一次ソース確認済み）

当初「サブドメインは別審査が必要」と誤認していたが、Google 公式ヘルプで確認した結果:

- **2023-03 以降、AdSense のサイト管理はルートドメイン単位**。サブドメインを「別サイト」として
  追加・管理できない（"You'll no longer be able to add or manage subdomains..."）。削除しても
  "will not impact ad serving or your earnings"。
- → `gatowostudio.com` が承認済みなら、**配下のサブドメインは別審査・別サイト追加なしで広告配信可**。
- `ads.txt` はルートの `gatowostudio.com/ads.txt` が継承。`subdomain=` 宣言は pub ID が異なる場合のみ
  必要だが、いけずは**同一 pub ID** なので追加作業不要。
- ⚠️ ただし **プロキシ転送（`/tools/x` → 200 rewrite → サブドメイン）は URL とオリジンがズレて
  広告が表示されない**（gatowo-studio CLAUDE.md の禁止事項）。サブドメインに広告スクリプトを直挿しする。
- 審査ゲートは無いが、薄いページは**運用中のポリシー措置**対象になり得る点は留意。

出典:
- Site management is changing in AdSense: https://support.google.com/adsense/answer/12170421
- Add a new site to your AdSense sites list: https://support.google.com/adsense/answer/9130110
- Ads.txt FAQs（subdomain= 宣言）: https://support.google.com/adsense/answer/9785052

## 決定

- **デプロイ構成: B（独立サブドメイン `ikezu.gatowostudio.com`）を採用。**
- **ホスティング: Netlify**（本家と同一アカウントに ikezu 用サイトを別途作成）。
- **中継関数: Netlify Functions**。草案の `functions/api/convert.js`（Cloudflare 形式）を移植する。
- **AdSense: 既存承認の `ca-pub-3511287061760981` を流用**、**手動ユニット**で配置、スクリプトは
  サブドメインのページに直挿し（プロキシ禁止）。別審査・ads.txt 追加は不要。

## 理由

AdSense 審査の観点では A と B は互角（どちらも別審査不要で承認済みドメイン配下に配信可）と判明したため、
判断軸は「既存資産の再利用＋UI 移植コスト（A）」対「和風デザイン維持＋consent/privacy 再構築（B）」に絞られた。
ユーザーは**草案の和風デザインの維持と独立運用の身軽さ**を優先し B を選択。広告配信が不調なら A への移行を
再検討する含み。ホスティングは本家と同じ Netlify に揃え、流儀・環境変数・将来の A 移行を容易にした。

## 結果と影響

- ポジティブな影響:
  - 草案の和風 UI（`web/index.html`）をそのまま使える。
  - AdSense は承認済み資産を流用でき、別審査・ads.txt 追加が不要。
  - 本家と同一プロバイダ（Netlify）で運用流儀が統一される。
- ネガティブな影響・トレードオフ:
  - consent/privacy/広告設定を本プロジェクトに**新規構築**する必要がある。
  - Netlify サイトが2本になり、運用対象が増える。
  - 中継関数を Cloudflare 形式 → Netlify 形式へ移植する初期コスト。
- 将来の見直しトリガー:
  - **サブドメインで広告がうまく配信されない場合**、A（`gatowostudio.com/tools/ikezu/` 同一ビルド統合）へ移行する。
