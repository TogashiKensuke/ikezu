// サーバーの都合で変換を止めたとき（日次キャップ到達＝issue #20、障害・API キー未設定＝issue #56）の画面案内の不変条件。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as client from "../web/public/convert-error.mjs";
import * as server from "../netlify/functions/convert.mjs";

const { DAILY_CAP_CODE: serverDailyCapCode, UNAVAILABLE_CODE: serverUnavailableCode } = server;
const { isDailyCapResponse, isUnavailableResponse } = client;

test("サーバーの識別子はすべてフロントにもあり、値がそろい、互いに違う", () => {
  const codes = (module) => Object.fromEntries(Object.entries(module).filter(([name]) => name.endsWith("_CODE")));
  assert.deepEqual(codes(client), codes(server));
  const values = Object.values(codes(server));
  assert.equal(new Set(values).size, values.length);
  assert.equal(server.DAILY_CAP_CODE, "daily_cap");
});

test("日次キャップの 503 だけを案内の対象にし、他のエラーは従来表示のまま", () => {
  assert.equal(isDailyCapResponse(503, { error: "x", code: serverDailyCapCode }), true);
  assert.equal(isDailyCapResponse(503, { error: "準備中" }), false);
  assert.equal(isDailyCapResponse(429, { error: "x", code: serverDailyCapCode }), false);
  assert.equal(isDailyCapResponse(502, { error: "x" }), false);
  assert.equal(isDailyCapResponse(503, null), false);
});

test("障害の 503 だけを障害の案内の対象にする", () => {
  assert.equal(isUnavailableResponse(503, { error: "x", code: serverUnavailableCode }), true);
  assert.equal(isDailyCapResponse(503, { error: "x", code: serverUnavailableCode }), false);
  assert.equal(isUnavailableResponse(503, { error: "x", code: serverDailyCapCode }), false);
  assert.equal(isUnavailableResponse(503, { error: "x" }), false);
  assert.equal(isUnavailableResponse(502, { error: "x", code: serverUnavailableCode }), false);
  assert.equal(isUnavailableResponse(503, null), false);
});

let noticeBlock, appJs;
before(async () => {
  const indexHtml = await readFile(new URL("../web/index.njk", import.meta.url), "utf8");
  noticeBlock = indexHtml.match(/<div class="capnotice"[\s\S]*?<\/nav>/)?.[0];
  assert.ok(noticeBlock, "capnotice が無い");
  appJs = await readFile(new URL("../web/public/app.js", import.meta.url), "utf8");
});

test("案内ブロックは初期非表示で、例文集・辞典・クイズ・カードへ導く", () => {
  assert.match(noticeBlock, /\bhidden\b/);
  assert.match(noticeBlock, /本日の変換上限に達しました/);
  for (const href of ["/reibun/", "/jiten/", "/quiz/", "/card/"]) assert.ok(noticeBlock.includes(`href="${href}"`), href);
});

test("上限到達の文だけが capreached の中にあり、障害のときに隠せる", () => {
  const capOnly = noticeBlock.match(/<p id="capreached">([\s\S]*?)<\/p>/)?.[1];
  assert.ok(capOnly, "capreached が無い");
  const shared = noticeBlock.replace(capOnly, "");
  assert.match(capOnly, /本日の変換上限に達しました/);
  assert.doesNotMatch(shared, /上限に達|店じまい|明日/);
});

test("app.js は上限到達の表示時に convert_daily_cap を送る", () => {
  assert.match(appJs, /isDailyCapResponse\(res\.status, data\)[\s\S]*?trackEvent\("convert_daily_cap"\)/);
});
