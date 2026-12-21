import { test } from "node:test";
import assert from "node:assert/strict";
import { walkSetup, forward, right, clampPitch, EYE_M } from "../lib/ui/walk3d.ts";

test("bangunan: mata 1,6 m di atas dasar, mulai di luar sisi depan", () => {
  const s = walkSetup({ min: [-5, 0, -8], max: [5, 6, 8] });
  assert.equal(s.eye, EYE_M);
  assert.deepEqual(s.start, [0, 1.6, 8 + 3.2]);
  assert.equal(s.speed, 1.6);
  assert.equal(s.radius, 0.3);
  assert.equal(s.step, 0.35);
});

test("benda kecil: mata dan kecepatan ikut skala benda", () => {
  const s = walkSetup({ min: [0, 0, 0], max: [1, 1, 1] });
  assert.equal(s.eye, 0.5);
  assert.ok(Math.abs(s.speed - 0.5) < 1e-9);
  assert.ok(s.start[2] > 1, "mulai di luar benda");
});

test("model datar tetap punya tinggi mata positif", () => {
  assert.ok(walkSetup({ min: [0, 0, 0], max: [4, 0, 4] }).eye > 0);
});

test("arah maju dan kanan saling tegak lurus", () => {
  for (const yaw of [0, 0.7, Math.PI / 2, 3]) {
    const [fx, fz] = forward(yaw), [rx, rz] = right(yaw);
    assert.ok(Math.abs(fx * rx + fz * rz) < 1e-9);
  }
  assert.deepEqual(forward(0).map((v) => v + 0), [0, -1]);
  const r0 = right(0).map((v) => v + 0);
  assert.deepEqual(r0, [1, 0]);
});

test("pitch dibatasi supaya kamera tidak terbalik", () => {
  assert.equal(clampPitch(3), 1.4);
  assert.equal(clampPitch(-3), -1.4);
  assert.equal(clampPitch(0.2), 0.2);
});
