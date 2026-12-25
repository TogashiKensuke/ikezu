// lib/log.mjs — Turnstile と Claude API の失敗を、秘密や入力文を含めずにログへ書くための整形。

// 例外は名前と、原因の番号（ENOTFOUND など）だけにする。
// message は書かない。不正な API キーや、受け取った応答の一部がそのまま入ることがある。
export function errorLabel(e) {
  return [e?.name, e?.cause?.code].filter(Boolean).join(" ") || "不明";
}

// 外部が返したエラーの種類。決まった形の識別子だけを通し、それ以外の文字列は書かない。
export function safeErrorCode(value) {
  return typeof value === "string" && /^[a-z_-]{1,40}$/.test(value) ? value : "不明";
}
