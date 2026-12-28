import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { pick } from "../lib/i18n.ts";
import {
  fmtFact, fmtLen, groups, itemText, itemsCsv, materialUse, materialsCsv, measure, placeOf, readCatalog, refState, refText, sameKind, seatsAt, sizeText, turnedBox, type Fact,
} from "../lib/ui/benda3d.ts";
import { sceneCatalog } from "../lib/ui/inspect3d.ts";

const raw = () => ({
  v: 1,
  kategori: [["Furnitur", "Furniture"], ["Dinding", "Walls"]],
  elev: [0, 3.11],
  lantai: [["Lantai 1", "Floor 1"], ["Lantai 2", "Floor 2"]],
  ruang: [["Hall utama", "Main hall"]],
  sumber: [["Panduan", "Guide"]],
  bahan: [{ n: ["Kayu ceri", "Cherry wood"], w: "#855940", u: [150, 150], g: "data:image/webp;base64,AAAA" }, { n: ["Kaca", "Glass"], w: "#808080", a: 0.5, s: "Translucent Glass" }],
  jenis: [
    { n: ["Meja makan", "Dining table"], k: 0, d: [70, 70, 70], m: [[0, 1.06]], x: [["Tinggi permukaan", "Tabletop height", 70, "cm", [74, 76], 0]] },
    { n: ["Kursi", "Chair"], k: 0, d: [49.8, 41.3, 95.8], m: [[0, 0.49], [1, 0.02]], t: 1 },
    { n: ["Dinding", "Wall"], k: 1, d: [5377.5, 15, 620], m: [[1, 200]], p: 1 },
  ],
  item: [
    [0, 1, 0, [0, 0.35, 0], 0, { x: [["Kapasitas", "Seats", 2, "orang"]] }],
    [1, 1, 0, [0.6, 0.48, 0], 0, { s: [[1, 26]], w: [4, 182], m: 1 }],
    [1, 2, -1, [0.6, 3.6, 0], 0, 0],
    [2, 1, -1, [5, 3, 0], 0, 0],
  ],
  kursi: [[1, 1], [2, 1]],
});
const load = () => readCatalog({ benda: raw() })!;

test("katalog benda dibaca lengkap dengan hubungan antarbenda", () => {
  const c = load();
  assert.equal(c.items.length, 4);
  assert.equal(pick(c.kinds[0].name, "en"), "Dining table");
  assert.deepEqual(placeOf(c, c.items[0]).map((s) => pick(s, "id")), ["Lantai 1", "Hall utama"]);
  assert.deepEqual(placeOf(c, c.items[2]).map((s) => pick(s, "id")), ["Lantai 2"]);
  assert.deepEqual(sameKind(c, 2), [2, 3]);
  assert.deepEqual(seatsAt(c, 1), [2]);
  assert.deepEqual(c.items[1].wall, [4, 182]);
  assert.equal(c.kinds[1].guessed, true);
});

test("katalog yang rusak ditolak utuh, gambar selain data gambar diabaikan", () => {
  const broken: ((r: any) => void)[] = [
    (r) => { r.v = 2; }, (r) => { r.item[0][0] = 9; }, (r) => { r.item[1][5].s = [[77, 1]]; }, (r) => { r.bahan[0].w = "red;background:url(x)"; },
    (r) => { r.jenis[0].x[0][3] = "mil"; }, (r) => { r.jenis[0].d = [NaN, 1, 1]; }, (r) => { r.item[0][3] = "0,0,0"; }, (r) => { r.kategori = "x"; }, (r) => { r.item = []; },
  ];
  for (const f of broken) { const r = raw(); f(r); assert.equal(readCatalog({ benda: r }), null, f.toString()); }
  for (const bad of [null, undefined, {}, { benda: 1 }]) assert.equal(readCatalog(bad), null);
  const r = raw();
  r.bahan[0].g = "https://contoh.test/a.png";
  assert.equal(readCatalog({ benda: r })!.mats[0].image, undefined);
});

test("ukuran dan satuan mengikuti bahasa", () => {
  const c = load();
  assert.equal(sizeText(c.kinds[1], "id"), "49,8 × 41,3 × 95,8 cm");
  assert.equal(sizeText(c.kinds[2], "id"), "53,78 × 0,15 × 6,2 m");
  assert.equal(fmtLen(299.9, "en"), "299.9 cm");
  assert.equal(fmtLen(300, "id"), "3 m");
  assert.equal(fmtFact({ value: 8.1, unit: "ratio" }, "id"), "1 : 8,1");
  assert.equal(fmtFact({ value: 1, unit: "people" }, "en"), "1 person");
});

test("acuan: sesuai, di bawah, di atas, dan batas satu sisi", () => {
  const f = (value: number, ref: Fact["ref"], unit: Fact["unit"] = "cm"): Fact => ({ label: "x", value, unit, ref });
  assert.equal(refState(f(70, [74, 76])), "low");
  assert.equal(refState(f(75, [74, 76])), "in");
  assert.equal(refState(f(73.5, [74, 76])), "in"); // pembulatan
  assert.equal(refState(f(7, [null, 6], "deg")), "high");
  assert.equal(refState(f(84, [80, null])), "in");
  assert.equal(refState({ label: "x", value: 3, unit: "cm" }), null);
  assert.equal(refText(f(1, [74, 76]), "id"), "74–76 cm");
  assert.equal(refText(f(1, [null, 6], "deg"), "id"), "paling besar 6°");
});

test("pencarian dan saringan benda", () => {
  const c = load();
  assert.deepEqual(groups(c, {}, "id").map((g) => [pick(g.name, "id"), g.items.length]), [["Kursi", 2], ["Meja makan", 1], ["Dinding", 1]]);
  assert.deepEqual(groups(c, { text: "kayu HALL" }, "id").flatMap((g) => g.items).sort(), [1, 2]);
  assert.deepEqual(groups(c, { text: "glass" }, "en").flatMap((g) => g.items).sort(), [2, 3, 4]);
  assert.deepEqual(groups(c, { floor: 1 }, "id").flatMap((g) => g.items), [3]);
  assert.deepEqual(groups(c, { cat: 1 }, "id").flatMap((g) => g.items), [4]);
});

test("pemakaian bahan dijumlah di semua benda", () => {
  const use = materialUse(load());
  assert.equal(use[0].mat, 1);
  assert.ok(Math.abs(use[0].area - 200.04) < 1e-9);
  assert.deepEqual(use[1].items, [1, 2, 3]);
});

test("CSV: pemisah mengikuti bahasa, rumus dari nama komponen dimatikan", () => {
  const c = load();
  c.kinds[0].source = "=HYPERLINK(1)";
  const id = itemsCsv(c, [1, 2], "id").split("\r\n");
  assert.equal(id.length, 4); // kepala, dua baris, akhir baris
  assert.ok(id[1].startsWith("1;Meja makan;Furnitur;Lantai 1;Hall utama;70;70;70;0;"));
  assert.ok(id[1].endsWith("'=HYPERLINK(1)"));
  assert.ok(id[2].includes(";49,8;41,3;95,8;"));
  assert.ok(itemsCsv(c, [2], "en").includes(",49.8,41.3,95.8,"));
  assert.ok(materialsCsv(c, "id").includes("Kaca;200,04;3;#808080;"));
  assert.match(itemText(c, 1, "id"), /^Meja makan\nFurnitur, Lantai 1, Hall utama\nPanjang: 70 cm/);
});

test("kotak benda mengikuti arah benda, bukan sumbu bangunan", () => {
  const g = new THREE.BoxGeometry(2, 1, 0.5), turn = new THREE.Matrix4().makeRotationY(0.5).setPosition(3, 1, -2);
  g.applyMatrix4(turn);
  const b = turnedBox(g.attributes.position.array)!;
  const sides = [b.size[0], b.size[2]].sort((p, q) => q - p);
  assert.ok(Math.abs(sides[0] - 2) < 0.02 && Math.abs(sides[1] - 0.5) < 0.05 && Math.abs(b.size[1] - 1) < 1e-6);
  assert.ok(Math.hypot(b.center[0] - 3, b.center[1] - 1, b.center[2] + 2) < 0.02);
  // Sudutnya sama dengan rotation.y Three.js: sudut kotak yang dibangun ulang harus kembali ke titik asalnya.
  const back = new THREE.Vector3(b.size[0] / 2, 0, b.size[2] / 2).applyAxisAngle(new THREE.Vector3(0, 1, 0), b.angle).add(new THREE.Vector3(...b.center));
  const p = g.attributes.position;
  let near = Infinity;
  for (let i = 0; i < p.count; i++) near = Math.min(near, Math.hypot(p.getX(i) - back.x, p.getZ(i) - back.z));
  assert.ok(near < 0.03);
  assert.equal(turnedBox([]), null);
});

test("alat ukur memisahkan jarak mendatar dan beda tinggi", () => {
  const s = measure([0, 0, 0], [3, 1, 4]);
  assert.ok(Math.abs(s.flat - 500) < 1e-9 && Math.abs(s.rise - 100) < 1e-9 && Math.abs(s.total - Math.sqrt(26) * 100) < 1e-9);
});

test("GLB tanpa data benda: katalog dari nama komponen", () => {
  const wood = new THREE.MeshStandardMaterial({ name: "Kayu_Jati", color: 0x855940 }), root = new THREE.Group();
  for (let i = 0; i < 2; i++) {
    const chair = new THREE.Group();
    chair.name = `Kursi_${i + 1}`;
    // Dua bahan pada satu mesh: GLTFLoader menamai anaknya induk_1, induk_2.
    for (const n of [1, 2]) { const part = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1, 0.4), wood); part.name = `Kursi_${i + 1}_${n}`; chair.add(part); }
    chair.position.x = i * 2;
    root.add(chair);
  }
  const lone = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  lone.name = "mesh_12";
  root.add(lone);
  const { catalog: c, ids } = sceneCatalog(root);
  assert.equal(c.items.length, 3);
  assert.equal(c.rough, true);
  assert.deepEqual(sameKind(c, 1), [1, 2]);
  assert.equal(c.kinds[0].name, "Kursi");
  assert.deepEqual(c.kinds[0].size, [50, 40, 100]);
  assert.equal(c.mats[0].name, "Kayu Jati");
  assert.ok(Math.abs(c.kinds[0].mats[0][1] - 2 * (2 * (0.5 * 1 + 0.4 * 1 + 0.5 * 0.4))) < 1e-3);
  assert.equal(pick(c.kinds[c.items[2].kind].name, "id"), "Benda tanpa nama");
  assert.equal(ids.size, 5);
});
