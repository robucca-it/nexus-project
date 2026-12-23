import { test } from "node:test";
import assert from "node:assert/strict";
import { onPicture } from "../lib/ui/previewClick.ts";

test("pratinjau: sisi kosong di samping gambar terhitung di luar gambar", () => {
  const box = { left: 20, top: 10, width: 1000, height: 600 };
  const tall = { width: 400, height: 600 }; // tergambar x 320..720
  assert.equal(onPicture(box, tall, 520, 300), true);
  assert.equal(onPicture(box, tall, 330, 20), true);
  assert.equal(onPicture(box, tall, 300, 300), false);
  assert.equal(onPicture(box, tall, 740, 300), false);
  const wide = { width: 4000, height: 1000 }; // diperkecil: tergambar y 185..435
  assert.equal(onPicture(box, wide, 30, 300), true);
  assert.equal(onPicture(box, wide, 520, 100), false);
  assert.equal(onPicture(box, { width: 0, height: 0 }, 520, 300), false, "belum dimuat");
});
