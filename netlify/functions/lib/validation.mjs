// lib/validation.mjs — 入力本文のバリデーション。

export const MAX_INPUT_CHARS = 50; // フロント web/index.html の <textarea maxlength> と同期させること

// 本音テキストの検証。成功 {ok:true, text}（trim 済み）/ 失敗 {ok:false, error}（京都弁メッセージ）。
export function validateInput(text) {
  if (typeof text !== "string") return { ok: false, error: "本音を入力しておくれやす。" };
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, error: "本音を入力しておくれやす。" };
  if (trimmed.length > MAX_INPUT_CHARS) return { ok: false, error: "ちょっと長すぎますえ(50文字まで)。" };
  return { ok: true, text: trimmed };
}
