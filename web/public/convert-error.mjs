// 変換 API のエラー応答の見分けと、失敗時の案内文の選択（app.js が使う）。
// 同じ番号が別の理由でも返るので、番号と識別子の両方で見分ける。
// サーバーの都合で変換を止めた 503 では、変換を使わないページへの案内を出す。403 と 502 は計測だけに使う。
// 識別子は netlify/functions/convert.mjs の同名の定数と同期（テストで固定）。
export const DAILY_CAP_CODE = "daily_cap"; // 日次キャップ到達
export const UNAVAILABLE_CODE = "unavailable"; // 保存先の障害か API キー未設定
export const TURNSTILE_REJECTED_CODE = "turnstile_rejected"; // 人の確認で断った
export const AI_FAILED_CODE = "ai_failed"; // Claude API の失敗

const responseMatcher = (expectedStatus, code) => (status, data) => status === expectedStatus && data?.code === code;
export const isDailyCapResponse = responseMatcher(503, DAILY_CAP_CODE);
export const isUnavailableResponse = responseMatcher(503, UNAVAILABLE_CODE);
export const isTurnstileRejectedResponse = responseMatcher(403, TURNSTILE_REJECTED_CODE);
export const isAiFailedResponse = responseMatcher(502, AI_FAILED_CODE);

const NETWORK_ERROR = "つながりが悪いようどす。電波を確かめて、もういっぺん試しておくれやす。";
const SERVER_ERROR = "変換に失敗しましたわ。もういっぺん試しておくれやす。";

// 変換に失敗したときの案内文を選ぶ。例外の message はブラウザの英語の文なので使わない（issue #40）。
// received: 応答を最後まで受け取れたか / data: 応答の JSON（JSON でなければ null）
export function convertErrorMessage({ received, data }) {
  if (!received) return NETWORK_ERROR;
  return typeof data?.error === "string" && data.error ? data.error : SERVER_ERROR;
}
