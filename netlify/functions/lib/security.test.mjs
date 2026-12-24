// 依存ゼロの単体テスト。Origin/Referer・ローカル開発の判定と、鍵なしの Turnstile 検証を I/O 無しで検証する。
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin, isLocalDev, verifyTurnstile } from "./security.mjs";

const reqWith = (headers) => ({ headers: new Headers(headers) });

test("isAllowedOrigin: 許可オリジンは true、それ以外は false", () => {
  assert.equal(isAllowedOrigin(reqWith({ origin: "https://ikezu.gatowostudio.com" })), true);
  assert.equal(isAllowedOrigin(reqWith({ origin: "https://evil.example.com" })), false);
});

test("isAllowedOrigin: Origin 無し→Referer で判定、どちらも無ければ false", () => {
  assert.equal(isAllowedOrigin(reqWith({ referer: "https://ikezu.gatowostudio.com/" })), true);
  assert.equal(isAllowedOrigin(reqWith({ referer: "https://evil.example.com/x" })), false);
  assert.equal(isAllowedOrigin(reqWith({})), false);
});

test("isLocalDev: deploy.context が dev のときだけ true（不明・プレビューは false）", () => {
  assert.equal(isLocalDev({ deploy: { context: "dev" } }), true);
  for (const value of ["production", "deploy-preview", "branch-deploy", "", "DEV", "something-new", undefined]) {
    assert.equal(isLocalDev({ deploy: { context: value } }), false, String(value));
  }
  for (const context of [undefined, null, {}, { deploy: null }]) assert.equal(isLocalDev(context), false);
});

test("verifyTurnstile: 鍵なしは既定で拒否し、ローカル開発だけ通す", async (t) => {
  delete process.env.TURNSTILE_SECRET;
  t.mock.method(console, "error", () => {});
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({ success: true }));
  assert.equal(await verifyTurnstile("token", "203.0.113.5"), false);
  assert.equal(await verifyTurnstile("token", "203.0.113.5", { localDev: true }), true);
  assert.equal(fetchMock.mock.callCount(), 0);
});
