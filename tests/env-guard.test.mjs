// tests/test-env.mjs（環境変数のリセット）が効いていること・漏れが無いことの見張り。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { RESET_NAMES, RESET_PREFIX } from "./test-env.mjs";

const functionsDir = fileURLToPath(new URL("../netlify/functions/", import.meta.url));

test("テストの子プロセスにも --import が渡り、本番の環境変数が消えている", () => {
  // このファイル自身の import でも変数は消えるので、値だけでなく --import が渡っていることも見る。
  assert.match(process.execArgv.join(" "), /--import[ =]\S*test-env\.mjs/, "npm test で実行すること（node --test を直接叩くと本番値が残る）");
  for (const name of RESET_NAMES) assert.equal(process.env[name], undefined, name);
});

test("関数が読む環境変数はすべてリセット対象に入っている", async () => {
  const files = (await readdir(functionsDir, { recursive: true }))
    .filter((f) => f.endsWith(".mjs") && !f.endsWith(".test.mjs"));
  const used = new Set();
  for (const f of files) {
    const src = await readFile(functionsDir + f, "utf8");
    for (const m of src.matchAll(/process\.env\.([A-Z0-9_]+)/g)) used.add(m[1]);
    for (const m of src.matchAll(/envInt\("([A-Z0-9_]+)"/g)) used.add(m[1]);
  }
  assert.ok(used.size > 0);
  for (const name of used) {
    assert.ok(RESET_NAMES.includes(name) || name.startsWith(RESET_PREFIX), `${name} が tests/test-env.mjs のリセット対象に無い`);
  }
});
