import { test } from "node:test";
import assert from "node:assert/strict";
import {
  angleDelta, turnToward, moveDir, facingOf, fall, boomLength, isDoorName, isLeafName, isSlidingName, isFixedName, isWindowName,
  doorAxes, isLeafShape, swingSign, ease, findBackrest, sitPhase, poseFor, mixPose, BODY, VIEWS,
} from "../lib/ui/tour3d.ts";
import { forward } from "../lib/ui/walk3d.ts";

const near = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test("selisih sudut selalu lewat jalan terpendek", () => {
  near(angleDelta(0, 0.5), 0.5);
  near(angleDelta(3, -3), Math.PI * 2 - 6);
  near(angleDelta(-3, 3), 6 - Math.PI * 2);
  near(angleDelta(0, Math.PI * 4 + 0.2), 0.2);
});

test("avatar berputar bertahap dan tidak melewati sasaran", () => {
  near(turnToward(0, 1, 0.3), 0.3);
  near(turnToward(0, 0.2, 0.3), 0.2);
  near(turnToward(3, -3, 0.1), 3.1); // memutar lewat PI, bukan balik lewat nol
});

test("arah gerak mengikuti kamera dan zona mati tuas", () => {
  const diam = moveDir(0.05, 0.05, 0);
  assert.deepEqual([diam.dx, diam.dz, diam.mag], [0, 0, 0]);
  const maju = moveDir(0, 1, 0);
  near(maju.dx, 0); near(maju.dz, -1); near(maju.mag, 1);
  const kanan = moveDir(1, 0, 0);
  near(kanan.dx, 1); near(kanan.dz, 0);
  const serong = moveDir(1, 1, 0.8);
  near(Math.hypot(serong.dx, serong.dz), 1); // tetap vektor satuan
  assert.equal(serong.mag, 1); // besar masukan dibatasi 1
  near(moveDir(0, 0.5, 0).mag, 0.5);
});

test("hadap avatar searah langkahnya", () => {
  for (const yaw of [0, 0.7, -2, 3]) {
    const [fx, fz] = forward(yaw);
    near(angleDelta(facingOf(fx, fz), yaw), 0);
  }
});

test("jatuh berhenti tepat di lantai, lompat naik lalu turun", () => {
  const a = fall(1, 0, 0, 0.1, 10);
  assert.equal(a.grounded, false);
  assert.ok(a.y < 1 && a.vy < 0);
  assert.deepEqual(fall(0.01, -5, 0, 0.1, 10), { y: 0, vy: 0, grounded: true });
  let s = { y: 0, vy: 4, grounded: false }, top = 0, steps = 0;
  do { s = fall(s.y, s.vy, 0, 1 / 60, 15); top = Math.max(top, s.y); steps++; } while (!s.grounded && steps < 600);
  assert.ok(s.grounded && top > 0.4 && top < 0.6, `puncak ${top}`);
});

test("lompat tidak dibatalkan di bingkai pertama (dt 0) atau saat lantai menanjak", () => {
  // Bingkai pertama setelah putaran gambar tidur punya dt 0: kaki masih di lantai tetapi sedang naik.
  assert.deepEqual(fall(0, 4, 0, 0, 15), { y: 0, vy: 4, grounded: false });
  // Lari di tanjakan: lantai sudah lebih tinggi dari kaki, lompatan tetap berjalan.
  assert.equal(fall(0, 4, 0.05, 1 / 60, 15).grounded, false);
});

test("lengan kamera memendek di depan dinding tetapi tidak di bawah batas", () => {
  assert.equal(boomLength(3.4, null, 0.2, 0.3), 3.4);
  near(boomLength(3.4, 2, 0.2, 0.3), 1.8);
  assert.equal(boomLength(3.4, 0.1, 0.2, 0.3), 0.3);
  assert.equal(boomLength(3.4, 9, 0.2, 0.3), 3.4);
});

test("nama komponen pintu dikenali, bagian di sekitarnya tidak", () => {
  for (const n of ["Pintu Utama", "Door_Bedroom#1", "door", "DOORS", "Pintu-01", "Gerbang depan", "Main Gate", "Pintu lantai atas"]) assert.ok(isDoorName(n), n);
  for (const n of ["Outdoor lamp", "Indoor plant", "Kusen pintu", "Door frame", "Door handle", "Gagang pintu", "Balok atas pintu", "Sekat atas pintu", "Dinding pintu", "Doormat", "Keset pintu", "Meja", ""]) assert.ok(!isDoorName(n), n);
  assert.ok(isLeafName("Daun"));
  assert.ok(isLeafName("door leaf"));
  assert.ok(!isLeafName("Kusen"));
  assert.ok(isSlidingName("Pintu geser"));
  assert.ok(isSlidingName("Sliding Door"));
  assert.ok(!isSlidingName("Pintu Utama"));
});

test("engsel di ujung lebar terdekat dengan titik asal komponen", () => {
  // Titik asal di sudut engsel, sumbu Y tegak.
  const a = doorAxes({ min: [0, 0, -0.02], max: [0.9, 2.1, 0.02] }, [0, 1, 0], [1, 1, 1]);
  assert.deepEqual([a.up, a.wide, a.thin], [1, 0, 2]);
  assert.deepEqual(a.hinge, [0, 0, 0]);
  assert.deepEqual(a.free, [0.9, 0, 0]);
  // Titik asal di ujung maksimum: engsel pindah ke sana.
  const b = doorAxes({ min: [-0.9, 0, -0.02], max: [0, 2.1, 0.02] }, [0, 1, 0], [1, 1, 1]);
  assert.equal(b.hinge[0], 0);
  assert.equal(b.free[0], -0.9);
  // Titik asal di tengah: ujung minimum.
  const c = doorAxes({ min: [-0.45, 0, -0.02], max: [0.45, 2.1, 0.02] }, [0, 1, 0], [1, 1, 1]);
  assert.equal(c.hinge[0], -0.45);
  assert.equal(c.free[0], 0.45);
});

test("ekspor Z-atas (SketchUp) dan sumbu berskala tetap terbaca", () => {
  const a = doorAxes({ min: [0, -0.02, 0], max: [0.9, 0.02, 2.1] }, [0, 0, 1], [1, 1, 1]);
  assert.deepEqual([a.up, a.wide, a.thin], [2, 0, 1]);
  assert.deepEqual(a.hinge, [0, 0, 0]);
  // "Atas" dunia berlawanan dengan sumbu lokal: dasar daun ada di ujung maksimum.
  assert.equal(doorAxes({ min: [0, -0.02, -2.1], max: [0.9, 0.02, 0] }, [0, 0, -1], [1, 1, 1]).hinge[2], 0);
  // Lebar ditentukan ukuran dunia: sumbu X lokal diperkecil 0,01 sehingga Y yang lebih lebar.
  const s = doorAxes({ min: [0, 0, 0], max: [4, 0.9, 2.1] }, [0, 0, 1], [0.01, 1, 1]);
  assert.deepEqual([s.wide, s.thin], [1, 0]);
});

test("hanya daun seukuran pintu orang yang boleh berayun", () => {
  assert.ok(isLeafShape(0.9, 2.1, 0.04));
  assert.ok(isLeafShape(3, 2.4, 0.1)); // gerbang
  assert.ok(!isLeafShape(0.9, 0.3, 0.2)); // balok di atas pintu
  assert.ok(!isLeafShape(0.4, 0.7, 0.02)); // pintu lemari kecil
  assert.ok(!isLeafShape(0.9, 2.1, 0.9)); // balok, bukan daun
  assert.ok(!isLeafShape(8, 2.4, 0.2)); // dinding
  assert.ok(isLeafShape(0.09, 0.21, 0.004, 0.1)); // model berskala kecil
});

test("pintu berayun menjauh dari orang yang membukanya", () => {
  const hinge: [number, number] = [0, 0], free: [number, number] = [0.9, 0];
  const end = (sign: number): [number, number] => {
    // Putaran +Y sebesar seperempat lingkaran menggeser (x, z) ke (z, -x).
    const [x, z] = free;
    return sign > 0 ? [z, -x] : [-z, x];
  };
  for (const from of [[0.45, 1.2], [0.45, -1.2], [0.1, 0.4], [0.8, -3]] as [number, number][]) {
    const tip = end(swingSign(hinge, free, from));
    assert.ok(Math.sign(tip[1]) === -Math.sign(from[1]), `dari z=${from[1]} ujung daun ke z=${tip[1]}`);
  }
});

test("kurva animasi halus dari 0 ke 1", () => {
  assert.equal(ease(-1), 0);
  assert.equal(ease(0), 0);
  assert.equal(ease(0.5), 0.5);
  assert.equal(ease(1), 1);
  assert.equal(ease(4), 1);
});

test("pose berjalan: kaki dan lengan berlawanan, sendi tidak menekuk terbalik", () => {
  for (const gait of ["walk", "run"] as const) {
    for (let p = 0; p < Math.PI * 2; p += 0.37) {
      const o = poseFor(gait, p);
      near(o.legL, -o.legR);
      near(o.armL, -o.armR);
      near(Math.sign(o.armL) || 0, -(Math.sign(o.legL) || 0));
      assert.ok(o.kneeL >= 0 && o.kneeR >= 0 && o.elbowL >= 0 && o.elbowR >= 0);
      assert.ok(o.hips <= BODY.hips + 1e-9 && o.hips > BODY.hips - 0.11);
    }
  }
  assert.ok(Math.abs(poseFor("run", 1).legL) > Math.abs(poseFor("walk", 1).legL));
});

test("pose duduk: pinggul di atas dudukan, betis tegak", () => {
  const o = poseFor("sit", 0, 0.45);
  near(o.hips, 0.45 + BODY.seatPad);
  near(o.legL, o.kneeL); // tekukan lutut sama dengan angkat paha, jadi betis tetap tegak
  assert.ok(o.legL > 1.2 && o.legL < 1.9);
  // Dudukan rendah: lutut lebih tinggi dari pinggul. Dudukan tinggi: paha menurun.
  assert.ok(poseFor("sit", 0, 0.25).legL > o.legL);
  assert.ok(poseFor("sit", 0, 0.7).legL < o.legL);
  assert.ok(poseFor("sit", 0, 0).hips >= 0.2);
});

test("campuran pose bergerak lurus antara dua pose", () => {
  const a = poseFor("idle", 0), b = poseFor("sit", 0);
  assert.deepEqual(mixPose(a, b, 0), a);
  assert.deepEqual(mixPose(a, b, 1), b);
  near(mixPose(a, b, 0.5).hips, (a.hips + b.hips) / 2);
});

test("tangan masuk saku hanya saat diam", () => {
  assert.equal(poseFor("idle", 0).pocket, 1);
  for (const g of ["walk", "run", "air", "sit"] as const) assert.equal(poseFor(g, 0.3).pocket, 0);
});

test("tanda duduk hanya menyala saat duduk", () => {
  assert.equal(poseFor("sit", 0).seated, 1);
  for (const g of ["idle", "walk", "run", "air"] as const) assert.equal(poseFor(g, 0.3).seated, 0);
  near(mixPose(poseFor("idle", 0), poseFor("sit", 0), 0.25).seated, 0.25);
});

test("urutan pandangan: orang ketiga, orang pertama, tampak atas", () => {
  assert.deepEqual(VIEWS, ["third", "first", "top"]);
});

test("bagian yang diam dan daun jendela tidak ikut berayun bersama daun pintu", () => {
  for (const n of ["Kusen kanan", "Door frame", "Ambang", "Threshold", "Dinding", "Keset"]) assert.equal(isFixedName(n), true, n);
  for (const n of ["Gagang luar", "Handle", "Kaca", "Mesh#7", "Daun"]) assert.equal(isFixedName(n), false, n);
  for (const n of ["Daun jendela", "Window leaf", "Jendela samping"]) assert.equal(isWindowName(n), true, n);
  for (const n of ["Daun pintu", "Pintu jendela", "Daun", "Outdoor"]) assert.equal(isWindowName(n), false, n);
});

test("sandaran kursi ditemukan, tepi meja diabaikan, sandaran tangan sofa saling meniadakan", () => {
  const P = Math.PI;
  // Kursi: sandaran di arah 0, daun meja (satu ketinggian) di arah seberangnya.
  const chair = findBackrest([
    { angle: -P / 8, levels: 3, dist: 0.24 }, { angle: 0, levels: 3, dist: 0.22 }, { angle: P / 8, levels: 3, dist: 0.24 },
    { angle: P, levels: 1, dist: 0.1 },
  ]);
  assert.ok(chair);
  near(chair.angle, 0);
  near(chair.dist, 0.22);
  // Sofa: tertahan kiri, kanan, dan belakang.
  const sofa = findBackrest([
    { angle: P / 2, levels: 2, dist: 0.4 }, { angle: 0, levels: 2, dist: 0.4 }, { angle: -P / 2, levels: 2, dist: 0.4 },
  ]);
  assert.ok(sofa);
  near(sofa.angle, 0);
  // Bangku, meja saja, atau tertahan sama kuat dari semua sisi: tidak ada sandaran.
  assert.equal(findBackrest([]), null);
  assert.equal(findBackrest([{ angle: 0, levels: 1, dist: 0.1 }]), null);
  assert.equal(findBackrest([0, 1, 2, 3].map((i) => ({ angle: (i * P) / 2, levels: 4, dist: 0.3 }))), null);
});

test("gerakan duduk: melangkah dulu, baru turun, badan tegak di awal dan akhir", () => {
  assert.deepEqual(sitPhase(0), { step: 0, drop: 0, bow: 0 });
  const end = sitPhase(1);
  near(end.step, 1); near(end.drop, 1); near(end.bow, 0);
  assert.equal(sitPhase(0.5).drop, 0);
  assert.ok(sitPhase(0.5).step > 0.9);
  assert.ok(sitPhase(0.75).bow > 0.4);
});
