import { test } from "node:test";
import assert from "node:assert/strict";
import { smoothPath } from "../lib/ticks.ts";

test("lengkung grafik: melewati semua titik dan tidak melampaui nilai di kedua ujung tiap ruas", () => {
  const pts = [[0, 80], [10, 85], [20, 10], [30, 84], [55, 84], [60, 70]] as const;
  const seg = smoothPath([...pts]).split(/[MC]/).slice(1).map((s) => s.split(" ").map(Number));
  assert.deepEqual(seg.map((s) => s.slice(-2)), pts.map((p) => [...p]));
  seg.slice(1).forEach((s, i) => {
    const lo = Math.min(pts[i][1], pts[i + 1][1]), hi = Math.max(pts[i][1], pts[i + 1][1]);
    for (const y of [s[1], s[3]]) assert.ok(y >= lo && y <= hi, `ruas ${i}: ${y}`);
  });
  assert.equal(smoothPath([[0, 5]]), "M0.00 5.00");
});
