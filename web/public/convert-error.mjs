// 変換 API のエラー応答の見分け（app.js が使う）。
// 日次キャップ到達の 503 だけを、他のエラーと区別して「上限到達の案内」に回す。
// 識別子 "daily_cap" は netlify/functions/convert.mjs の DAILY_CAP_CODE と同期（テストで固定）。
export const DAILY_CAP_CODE = "daily_cap";

export function isDailyCapResponse(status, data) {
  return status === 503 && !!data && data.code === DAILY_CAP_CODE;
}
