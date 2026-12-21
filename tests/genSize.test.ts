import { test } from "node:test";
import assert from "node:assert/strict";
import { loadingSize } from "../lib/ui/genSize.ts";

test("kotak tunggu mengikuti rasio, sisi terpanjang 360px", () => {
  assert.deepEqual(loadingSize("16:9"), { width: 360, aspectRatio: "16 / 9" });
  assert.deepEqual(loadingSize("9:16"), { width: 203, aspectRatio: "9 / 16" });
  assert.deepEqual(loadingSize("1:1"), { width: 360, aspectRatio: "1 / 1" });
});

test("rasio kosong atau aneh jatuh ke persegi", () => {
  for (const r of [undefined, null, "", "auto", "0:5", "16x9", "1:1;background:red"]) {
    assert.deepEqual(loadingSize(r), { width: 360, aspectRatio: "1 / 1" }, String(r));
  }
});
