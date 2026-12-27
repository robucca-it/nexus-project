import { test } from "node:test";
import assert from "node:assert/strict";
import { localPoint } from "../lib/ui/stageFull.ts";

const box = (left: number, top: number, width: number, height: number) => ({ left, top, width, height, right: left + width });

test("letak sentuhan biasa dihitung dari kiri atas elemen", () => {
  assert.deepEqual(localPoint(30, 50, box(10, 20, 390, 300), false), { x: 20, y: 30, w: 390, h: 300 });
});

test("panggung yang diputar 90°: atas HP = kiri gambar, kanan HP = atas gambar", () => {
  const phone = box(0, 0, 390, 844);
  assert.deepEqual(localPoint(390, 0, phone, true), { x: 0, y: 0, w: 844, h: 390 });
  assert.deepEqual(localPoint(390, 844, phone, true), { x: 844, y: 0, w: 844, h: 390 });
  assert.deepEqual(localPoint(0, 0, phone, true), { x: 0, y: 390, w: 844, h: 390 });
  // Jari bergeser ke bawah HP = ke kanan pada gambar yang mendatar.
  const a = localPoint(200, 300, phone, true), b = localPoint(200, 340, phone, true);
  assert.deepEqual([b.x - a.x, b.y - a.y], [40, 0]);
});
