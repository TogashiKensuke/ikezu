// 日次キャップ到達時の画面案内（issue #20）の不変条件。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { DAILY_CAP_CODE as clientCode, isDailyCapResponse } from "../web/public/convert-error.mjs";
import { DAILY_CAP_CODE as serverCode } from "../netlify/functions/convert.mjs";

test("日次キャップの識別子はサーバーとフロントで一致する", () => {
  assert.equal(clientCode, serverCode);
});

test("日次キャップの 503 だけを案内の対象にし、他のエラーは従来表示のまま", () => {
  assert.equal(isDailyCapResponse(503, { error: "x", code: serverCode }), true);
  assert.equal(isDailyCapResponse(503, { error: "準備中" }), false);
  assert.equal(isDailyCapResponse(429, { error: "x", code: serverCode }), false);
  assert.equal(isDailyCapResponse(502, { error: "x" }), false);
  assert.equal(isDailyCapResponse(503, null), false);
});

let indexHtml, appJs;
before(async () => {
  indexHtml = await readFile(new URL("../web/index.njk", import.meta.url), "utf8");
  appJs = await readFile(new URL("../web/public/app.js", import.meta.url), "utf8");
});

test("案内ブロックは初期非表示で、例文集・辞典・クイズ・カードへ導く", () => {
  const block = indexHtml.match(/<div class="capnotice"[\s\S]*?<\/nav>/)?.[0];
  assert.ok(block, "capnotice が無い");
  assert.match(block, /\bhidden\b/);
  assert.match(block, /本日の変換上限に達しました/);
  for (const href of ["/reibun/", "/jiten/", "/quiz/", "/card/"]) assert.ok(block.includes(`href="${href}"`), href);
});

test("app.js は上限到達の表示時に convert_daily_cap を送る", () => {
  assert.match(appJs, /isDailyCapResponse\(res\.status, data\)[\s\S]*?trackEvent\("convert_daily_cap"\)/);
});
