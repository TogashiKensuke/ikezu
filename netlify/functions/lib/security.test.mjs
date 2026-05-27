// 依存ゼロの単体テスト。Origin/Referer 判定を I/O 無しで検証する。
import { test } from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin } from "./security.mjs";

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
