// 本音クイズのロジックとデータの不変条件（issue #32）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { TITLES, titleFor, grade, converterHref } from "../web/public/quiz-logic.mjs";

const { questions } = JSON.parse(await readFile(new URL("../web/quiz.11tydata.json", import.meta.url), "utf8"));

test("問題は 8 問固定で、すべて場面・フレーズ・3 択・正解・解説がそろっている", () => {
  assert.equal(questions.length, 8);
  for (const q of questions) {
    for (const key of ["scene", "phrase", "explain"]) assert.ok(q[key], `${q.phrase} の ${key} が空`);
    assert.equal(q.choices.length, 3, q.phrase);
    assert.ok(q.choices.every(Boolean), q.phrase);
    assert.ok(Number.isInteger(q.answer) && q.answer >= 0 && q.answer < 3, q.phrase);
  }
});

test("正解の位置が全問同じに偏っていない", () => {
  assert.ok(new Set(questions.map((q) => q.answer)).size >= 2);
});

test("grade は正解数と間違えた問題の番号を返し、未回答は不正解", () => {
  const all = questions.map((q) => q.answer);
  assert.deepEqual(grade(questions, all), { correct: 8, total: 8, wrong: [] });
  const r = grade(questions, all.map((a, i) => (i === 2 ? (a + 1) % 3 : a)).slice(0, 7));
  assert.deepEqual(r.wrong, [2, 7]);
  assert.equal(r.correct, 6);
});

test("称号は 3 段階で、境界（0.4・0.8）をまたぐと切り替わる", () => {
  assert.equal(TITLES.length, 3);
  assert.equal(titleFor(0, 8).id, "hannari");
  assert.equal(titleFor(3, 8).id, "hannari");
  assert.equal(titleFor(4, 8).id, "kikijozu"); // 4/8 = 0.5
  assert.equal(titleFor(6, 8).id, "kikijozu");
  assert.equal(titleFor(7, 8).id, "daijin"); // 7/8 = 0.875
  assert.equal(titleFor(8, 8).id, "daijin");
  assert.equal(titleFor(99, 8).id, "daijin"); // 範囲外は丸める
  assert.equal(titleFor(-1, 8).id, "hannari");
});

test("titleFor は total が不正なら止まる", () => {
  for (const bad of [0, -1, 1.5, NaN]) assert.throws(() => titleFor(1, bad));
});

test("converterHref は本音を URL エンコードして ?q= に渡す", () => {
  assert.equal(converterHref("a b&c"), "/?q=a%20b%26c");
});
