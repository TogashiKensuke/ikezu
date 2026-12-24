// プリセット例文を API なしで答える仕組みの不変条件。画面側（API を呼ばないこと）は convert-error.test.mjs で確かめる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { PRESETS, presetAnswer } from "../web/public/presets.mjs";
import { MAX_INPUT_CHARS } from "../netlify/functions/lib/validation.mjs";

test("プリセットは入力上限以内で重複せず、答えを 2 つ以上持つ", () => {
  assert.ok(PRESETS.length > 0);
  assert.equal(new Set(PRESETS.map((p) => p.honne)).size, PRESETS.length);
  for (const p of PRESETS) {
    assert.ok(p.honne.length <= MAX_INPUT_CHARS, p.honne);
    assert.ok(p.answers.length >= 2 && p.answers.every((a) => a.trim()), p.honne);
    assert.equal(new Set(p.answers).size, p.answers.length, p.honne);
  }
});

test("presetAnswer: 表示中の答えは続けて出さず、乱数の両端でも候補から返す", () => {
  for (const p of PRESETS) {
    for (const previous of ["", ...p.answers]) {
      for (const r of [0, 0.5, 0.999999]) {
        const answer = presetAnswer(p.honne, previous, () => r);
        assert.ok(p.answers.includes(answer), p.honne);
        assert.notEqual(answer, previous);
      }
    }
  }
});

test("presetAnswer: プリセット以外の本音は null（API で変換する）", () => {
  assert.equal(presetAnswer("長居しすぎ"), null);
  assert.equal(presetAnswer(""), null);
  assert.equal(presetAnswer(PRESETS[0].honne + "！"), null);
});
