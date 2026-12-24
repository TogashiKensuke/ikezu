// 変換 API のエラー応答の見分けと、失敗時の案内文の選択（app.js が使う）。
// 日次キャップ到達の 503 だけを、他のエラーと区別して「上限到達の案内」に回す。
// 識別子 "daily_cap" は netlify/functions/convert.mjs の DAILY_CAP_CODE と同期（テストで固定）。
export const DAILY_CAP_CODE = "daily_cap";

export function isDailyCapResponse(status, data) {
  return status === 503 && !!data && data.code === DAILY_CAP_CODE;
}

const NETWORK_ERROR = "つながりが悪いようどす。電波を確かめて、もういっぺん試しておくれやす。";
const SERVER_ERROR = "変換に失敗しましたわ。もういっぺん試しておくれやす。";

// 変換に失敗したときの案内文を選ぶ。例外の message はブラウザの英語の文なので使わない（issue #40）。
// received: 応答を最後まで受け取れたか / data: 応答の JSON（JSON でなければ null）
export function convertErrorMessage({ received, data }) {
  if (!received) return NETWORK_ERROR;
  return typeof data?.error === "string" && data.error ? data.error : SERVER_ERROR;
}
