import test from "node:test";
import assert from "node:assert/strict";
import { createPace, type Grade } from "../lib/ui/pace3d.ts";

const run = (pace: ReturnType<typeof createPace>, ms: number, frames: number) => {
  let drops = 0;
  for (let i = 0; i < frames; i++) if (pace.frame(ms)) drops++;
  return drops;
};

test("komputer yang mulus tidak pernah diturunkan", () => {
  const pace = createPace(0);
  assert.equal(run(pace, 16.7, 2000), 0);
  assert.equal(run(pace, 33.4, 2000), 0, "layar 30 gambar per detik masih mulus");
  assert.equal(pace.grade, 0);
});

test("turun setingkat demi setingkat bila terus patah, lalu berhenti", () => {
  const pace = createPace(0), seen: Grade[] = [];
  for (let i = 0; i < 400; i++) if (pace.frame(60)) seen.push(pace.grade);
  assert.deepEqual(seen, [1, 2]);
  assert.equal(run(pace, 60, 200), 0);
});

test("tanpa kartu grafis langsung ke jalur paling ringan", () => {
  const pace = createPace(0);
  assert.equal(run(pace, 400, 7), 0);
  assert.equal(pace.frame(400), true);
  assert.equal(pace.grade, 2);
});

test("satu jeda panjang (tab ditinggal) dan bingkai pertama tidak menurunkan mutu", () => {
  const pace = createPace(0);
  run(pace, 16.7, 100);
  assert.equal(pace.frame(60_000), false);
  assert.equal(run(pace, 16.7, 300), 0);
  assert.equal(run(pace, 0, 100), 0, "0 = animasi baru mulai");
  assert.equal(pace.grade, 0);
});

test("HP mulai dan tetap di jalur langsung", () => {
  const pace = createPace(2);
  assert.equal(run(pace, 500, 100), 0);
  assert.equal(pace.grade, 2);
});
