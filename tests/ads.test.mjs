// ads.js の広告ラベル。DOM の代役でスクリプトを丸ごと動かし、枠に入るラベルをページの言語ごとに確かめる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../web/public/ads.js", import.meta.url), "utf8");

function adLabel(lang) {
  const element = () => ({ style: {}, setAttribute() {} });
  const inserted = [];
  const zone = { dataset: { adUnit: "article" }, appendChild: (el) => inserted.push(el) };
  const document = {
    documentElement: { lang },
    head: { appendChild() {} },
    createElement: element,
    querySelectorAll: () => [zone],
  };
  vm.runInNewContext(source, { document, window: {} });
  return inserted.find((el) => el.className === "ad-label")?.textContent;
}

test("広告ラベルは日本語ページで「広告」、英語ページで Advertisement", () => {
  assert.equal(adLabel("ja"), "広告");
  assert.equal(adLabel("en"), "Advertisement");
});
