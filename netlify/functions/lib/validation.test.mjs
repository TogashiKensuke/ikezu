// 依存ゼロの単体テスト。実行: node --test "netlify/functions/**/*.test.mjs"
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateInput } from "./validation.mjs";

test("validateInput: 空・空白・非文字列を弾く", () => {
  assert.equal(validateInput("").ok, false);
  assert.equal(validateInput("   ").ok, false);
  assert.equal(validateInput(undefined).ok, false);
  assert.equal(validateInput(123).ok, false);
  assert.equal(validateInput({}).ok, false);
});

test("validateInput: 50文字超を弾き、正常入力は trim して通す", () => {
  assert.equal(validateInput("a".repeat(51)).ok, false);
  assert.equal(validateInput("a".repeat(50)).ok, true);
  const r = validateInput("  本音どす  ");
  assert.equal(r.ok, true);
  assert.equal(r.text, "本音どす");
});
