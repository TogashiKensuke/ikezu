// 本音クイズの採点・称号ロジック（DOM に触れない純粋関数。tests/quiz.test.mjs で単体テスト）。
// 称号は 3 段階。正解数 ÷ 全問数の割合で決めるので、出題数を変えても境界が崩れない。

export const TITLES = [
  { id: "hannari", min: 0, name: "はんなり見習い", comment: "まだまだ素直なお方どす。本音は聞こえたままで十分どすえ。" },
  { id: "kikijozu", min: 0.4, name: "聞き上手の京都通", comment: "含みを読むのが上手どすなぁ。場面を見る目が育ってはります。" },
  { id: "daijin", min: 0.8, name: "行間を読む達人", comment: "お見事どす。ほとんどの含みを聞き分けはりました。" },
];

// 正解数 → 称号。範囲外の値は 0〜total に丸める。
export function titleFor(correct, total) {
  if (!Number.isInteger(total) || total <= 0) throw new Error("total は 1 以上の整数");
  const ratio = Math.min(Math.max(correct, 0), total) / total;
  return [...TITLES].reverse().find((t) => ratio >= t.min);
}

// answers[i] = 選んだ選択肢の番号。正解数と、間違えた問題の番号を返す（未回答は不正解）。
export function grade(questions, answers) {
  const wrong = [];
  questions.forEach((q, i) => {
    if (answers[i] !== q.answer) wrong.push(i);
  });
  return { correct: questions.length - wrong.length, total: questions.length, wrong };
}

// 変換ツールへのリンク。本音を ?q= で渡す（入力欄に入るだけで自動変換はしない）。
export function converterHref(honne) {
  return `/?q=${encodeURIComponent(honne)}`;
}
