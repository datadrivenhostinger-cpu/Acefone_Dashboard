import assert from "node:assert/strict";
import { test } from "node:test";
import { columnBelowHeader, keywordKey, mergeKeywordLists } from "../src/lib/references";

test("keyword keys ignore case, spacing and invisible characters", () => {
  assert.equal(keywordKey(" Best  Power\u00a0Dialer\u200b "), "best power dialer");
});

test("only the keyword column below its header is read", () => {
  const rows = [["", "Country: India"], [], ["Category", "Keyword", "Jul-25"], ["A", "one", "5"], [], ["A", "two"]];
  assert.deepEqual(columnBelowHeader(rows, "Keyword"), ["one", "two"]);
  assert.throws(() => columnBelowHeader(rows, "Page"));
});

test("merging keeps spellings and every list", () => {
  assert.deepEqual(mergeKeywordLists({ A: ["Contact center"], B: ["contact center", "x"] }), [
    { key: "contact center", originals: ["Contact center", "contact center"], lists: ["A", "B"] },
    { key: "x", originals: ["x"], lists: ["B"] },
  ]);
});
