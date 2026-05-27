// 依存ゼロの単体テスト。最も壊れやすい「LLM 出力パース」を I/O 無しで検証する。
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAnthropicBody, parseIkezuResponse } from "./anthropic.mjs";

test("buildAnthropicBody: モデル・max_tokens・キャッシュ設定がコスト要件どおり", () => {
  const body = buildAnthropicBody("本音");
  assert.equal(body.model, "claude-haiku-4-5");
  assert.equal(body.max_tokens, 256);
  assert.equal(body.system[0].cache_control.type, "ephemeral");
  assert.equal(body.messages[0].content, "本音");
});

test("parseIkezuResponse: 正常な JSON 出力から ikezu を取り出す", () => {
  const data = { content: [{ type: "text", text: '{"ikezu":"よろしおすなぁ"}' }] };
  assert.deepEqual(parseIkezuResponse(data), { ok: true, ikezu: "よろしおすなぁ" });
});

test("parseIkezuResponse: コードフェンス付きでも除去して取り出す", () => {
  const data = { content: [{ type: "text", text: '```json\n{"ikezu":"おおきに"}\n```' }] };
  assert.deepEqual(parseIkezuResponse(data), { ok: true, ikezu: "おおきに" });
});

test("parseIkezuResponse: 非JSONの素テキストはそのまま採用", () => {
  const data = { content: [{ type: "text", text: "ええ覚悟どすなぁ" }] };
  assert.deepEqual(parseIkezuResponse(data), { ok: true, ikezu: "ええ覚悟どすなぁ" });
});

test("parseIkezuResponse: 前置き文＋JSON でも JSON 部分だけ取り出す", () => {
  const data = { content: [{ type: "text", text: '承知しました。\n{"ikezu":"よろしおすなぁ"}' }] };
  assert.deepEqual(parseIkezuResponse(data), { ok: true, ikezu: "よろしおすなぁ" });
});

test("parseIkezuResponse: 空 content は ok:false", () => {
  assert.equal(parseIkezuResponse({ content: [] }).ok, false);
  assert.equal(parseIkezuResponse({}).ok, false);
  assert.equal(parseIkezuResponse(null).ok, false);
});

test("parseIkezuResponse: max_tokens 途中切れは ok:false", () => {
  const data = { stop_reason: "max_tokens", content: [{ type: "text", text: '{"ikezu":"途中' }] };
  assert.equal(parseIkezuResponse(data).ok, false);
});

test("parseIkezuResponse: ikezu が文字列でなければ ok:false", () => {
  const data = { content: [{ type: "text", text: '{"ikezu":{"a":1}}' }] };
  assert.equal(parseIkezuResponse(data).ok, false);
});

test("parseIkezuResponse: content が配列でない場合は ok:false", () => {
  assert.equal(parseIkezuResponse({ content: "あかんやつ" }).ok, false);
});

test("parseIkezuResponse: ikezu キー欠落の JSON は ok:false", () => {
  const data = { content: [{ type: "text", text: '{"foo":1}' }] };
  assert.equal(parseIkezuResponse(data).ok, false);
});

test("parseIkezuResponse: { を含むが抽出不能なら ok:false (reason=unparseable)", () => {
  const data = { content: [{ type: "text", text: "なんや {壊れた のまま" }] };
  const r = parseIkezuResponse(data);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "unparseable");
});
