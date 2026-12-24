// サーバーの都合で変換を止めたとき（日次キャップ到達＝issue #20、障害・API キー未設定＝issue #56）の画面案内の不変条件。
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  DAILY_CAP_CODE as clientDailyCapCode,
  UNAVAILABLE_CODE as clientUnavailableCode,
  isDailyCapResponse,
  isUnavailableResponse,
} from "../web/public/convert-error.mjs";
import { DAILY_CAP_CODE as serverDailyCapCode, UNAVAILABLE_CODE as serverUnavailableCode } from "../netlify/functions/convert.mjs";

test("識別子はサーバーとフロントで一致する。上限到達は daily_cap のまま、障害とは別の値", () => {
  assert.equal(clientDailyCapCode, serverDailyCapCode);
  assert.equal(clientDailyCapCode, "daily_cap");
  assert.equal(clientUnavailableCode, serverUnavailableCode);
  assert.notEqual(clientUnavailableCode, clientDailyCapCode);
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
