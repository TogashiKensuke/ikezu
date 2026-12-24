// 全テストの前に読み込む環境の初期化（package.json の test で `--import` 指定）。
// Netlify のビルドは本番用の環境変数を持ったまま `npm test` を実行する（netlify.toml）。それをテストに持ち込むと:
//   - CONTEXT … 動作の判定には使わない。convert.mjs の一時的な確認用ログ（issue #43）が有無を読むだけなので、ログと一緒に外す
//   - IKEZU_* … 運用で変えた上限値（緊急停止の 0 など）でテストの前提が崩れる
//   - NETLIFY_BLOBS_CONTEXT … テストが本番の Blobs（レート制限・日次カウンタ）を実際に書き換えてしまう
//   - ANTHROPIC_API_KEY / TURNSTILE_SECRET … テストでは使わない（外部呼び出しはモック）
// テストに必要な値は各テストが自分で設定する。
// netlify/functions が新しい環境変数を読むようになったら RESET_NAMES に足す（IKEZU_ で始まるものは自動で消える）。
// 足し忘れは tests/env-guard.test.mjs が検出する。
export const RESET_NAMES = ["CONTEXT", "TURNSTILE_SECRET", "ANTHROPIC_API_KEY", "NETLIFY_BLOBS_CONTEXT"];
export const RESET_PREFIX = "IKEZU_";

for (const name of Object.keys(process.env)) {
  if (RESET_NAMES.includes(name) || name.startsWith(RESET_PREFIX)) delete process.env[name];
}
