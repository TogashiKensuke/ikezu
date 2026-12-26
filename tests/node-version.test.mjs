// 本番のビルド・CI・package.json の Node.js の版がそろっていること（issue #64）。
// ずれると「テストは通ったのに、本番は確かめていない版で動く」状態になる。
// 関数の版は Netlify の管理画面の設定でも変わるが、それはここでは検査できない（ADR-0004）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (rel) => readFile(new URL(`../${rel}`, import.meta.url), "utf8");

// ファイルの中の版の指定をすべて返す（引用符の有無と行末コメントは問わない）
async function versionsIn(rel, key) {
  const found = [...(await read(rel)).matchAll(new RegExp(`^\\s*${key}\\s*[=:]\\s*["']?([^"'\\s#]+)`, "gm"))];
  assert.ok(found.length > 0, `${rel} の ${key} が読めない`);
  return found.map((m) => m[1]);
}

test("Node.js の版が netlify.toml・gate.yml・package.json でそろっている", async () => {
  const production = await versionsIn("netlify.toml", "NODE_VERSION");
  const ci = await versionsIn(".github/workflows/gate.yml", "node-version");
  const { engines } = JSON.parse(await read("package.json"));

  assert.deepEqual([...new Set([...production, ...ci])], [production[0]], "netlify.toml と gate.yml の版がそろっていない");
  assert.equal(engines.node, `>=${production[0]}`, "package.json の engines が netlify.toml と違う");
});
