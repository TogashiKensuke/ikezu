// 変換 API のエラー応答の見分けと、失敗時の案内文の選択（app.js が使う）。
// サーバーの都合で変換を止めた 503 は、識別子で他のエラーと区別し、変換を使わないページへの案内を出す。
// 識別子は netlify/functions/convert.mjs の同名の定数と同期（テストで固定）。
export const DAILY_CAP_CODE = "daily_cap"; // 日次キャップ到達
export const UNAVAILABLE_CODE = "unavailable"; // 保存先の障害か API キー未設定

const isStoppedBy = (code, status, data) => status === 503 && data?.code === code;
export const isDailyCapResponse = (status, data) => isStoppedBy(DAILY_CAP_CODE, status, data);
export const isUnavailableResponse = (status, data) => isStoppedBy(UNAVAILABLE_CODE, status, data);

const NETWORK_ERROR = "つながりが悪いようどす。電波を確かめて、もういっぺん試しておくれやす。";
const SERVER_ERROR = "変換に失敗しましたわ。もういっぺん試しておくれやす。";

// 変換に失敗したときの案内文を選ぶ。例外の message はブラウザの英語の文なので使わない（issue #40）。
// received: 応答を最後まで受け取れたか / data: 応答の JSON（JSON でなければ null）
export function convertErrorMessage({ received, data }) {
  if (!received) return NETWORK_ERROR;
  return typeof data?.error === "string" && data.error ? data.error : SERVER_ERROR;
}
