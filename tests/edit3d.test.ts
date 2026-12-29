import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { MeshBVH } from "three-mesh-bvh";
import { openDb, createProject } from "../lib/db.ts";
import { pick } from "../lib/i18n.ts";
import { EditPatch, readModelEdits, writeModelEdits } from "../lib/modelEdits.ts";
import { readCatalog } from "../lib/ui/benda3d.ts";
import { carry, covers, edited, editsCsv, gap, level, matchParts, movable, moveText, norm, paintAt, patched, placed, repaint, rests, tidy, type Box, type Part, type Swath } from "../lib/ui/edit3d.ts";
import { createEditor } from "../lib/ui/editor3d.ts";
import { createInspector } from "../lib/ui/inspect3d.ts";
import { createMover } from "../lib/ui/mover3d.ts";

const box = (x: number, z: number, w = 1, d = 1, angle = 0, y = 0.5, h = 1): Box => ({ center: [x, y, z], size: [w, h, d], angle });
const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≠ ${b}`);

const raw = () => ({
  v: 1, kategori: [["Furnitur", "Furniture"], ["Pintu, jendela, dan kaca", "Doors, windows, and glass"], ["Lantai dan plat", "Floors and slabs"]],
  elev: [0], lantai: [["Lantai 1", "Floor 1"]], ruang: [["Hall utama", "Main hall"]], sumber: [],
  bahan: [
    { n: ["Kayu ceri", "Cherry wood"], w: "#855940", g: "data:image/webp;base64,AAAA", s: "Wood_Cherry" }, { n: ["Logam hitam", "Black metal"], w: "#202020", s: "Metal_Black" },
    { n: ["Belum diberi bahan", "No material yet"], w: "#ffffff" }, { n: ["Logam karat", "Rusty metal"], w: "#5a4a40", g: "data:image/webp;base64,AAAA", s: "Metal_Rust" },
  ],
  jenis: [
    { n: ["Kursi", "Chair"], k: 0, d: [100, 100, 100], m: [[0, 0.5], [1, 0.2]], s: "chair_01" },
    { n: ["Pintu kaca", "Glass door"], k: 1, d: [90, 5, 200], m: [[1, 1]] }, { n: ["Lantai", "Floor"], k: 2, d: [900, 900, 10], m: [[2, 80]], p: 2 },
  ],
  item: [[0, 1, 0, [0, 0.5, 0], 0, 0], [0, 1, 0, [3, 0.5, 0], 0, 0], [1, 1, 0, [6, 1, 0], 0, 0], [2, 1, 0, [0, 0, 0], 0, 0]],
  kursi: [],
});
const catalog = () => readCatalog({ benda: raw() })!;

test("perabot bisa dipindah, bagian bangunan tidak", () => {
  const c = catalog();
  assert.deepEqual([1, 2, 3, 4].map((id) => movable(c, id)), [true, true, false, false]);
  assert.equal(movable({ ...c, rough: true }, 4), true);
});

test("kelompok berputar bersama terhadap benda utamanya", () => {
  const quarter = Math.PI / 2, chair = box(1, 0);
  const v = carry(chair, undefined, [0, 0], [0, 0, 0, quarter]), to = placed(chair, v);
  near(to.center[0], 0); near(to.center[2], -1); near(to.angle, quarter);
  // Putaran dan geseran kedua dihitung dari letak terakhir, bukan dari desain asli.
  const back = carry(chair, v, [0, 0], [2, 0.1, 0, -quarter]);
  near(back[0], 2); near(back[1], 0.1); near(back[2], 0); near(back[3], 0);
  near(norm(Math.PI * 3), Math.PI);
  assert.equal(tidy([0.0004, 0, 0, 0]), undefined);
  assert.deepEqual(tidy([0.12345, 0, 0, 0.123456]), [0.123, 0, 0, 0.1235]);
});

test("jarak antarbenda memperhitungkan putarannya", () => {
  near(gap(box(0, 0), box(3, 0)), 200);
  near(gap(box(0, 0), box(1.2, 0.5)), 20);
  assert.equal(gap(box(0, 0), box(0.9, 0.9)), 0);
  near(gap(box(0, 0), box(3, 0, 1, 1, Math.PI / 4)), (3 - 0.5 - Math.SQRT1_2) * 100, 1e-6); // sudutnya menghadap ke sini
  assert.ok(covers(box(0, 0, 4, 1, Math.PI / 2), 0, 1.9));
  assert.ok(!covers(box(0, 0, 4, 1, Math.PI / 2), 1.9, 0));
  assert.ok(level(box(0, 0), box(1, 0)));
  assert.ok(!level(box(0, 0), box(0, 0, 0.3, 0.3, 0, 2.5, 0.4))); // lampu gantung di atas meja
});

test("barang di atas meja ikut, kursi di bawahnya tidak", () => {
  const table = box(0, 0, 2, 1, 0, 0.4, 0.8);
  assert.ok(rests(table, box(0.5, 0, 0.1, 0.1, 0, 0.9, 0.2)));
  assert.ok(!rests(table, box(0.5, 0.2, 0.5, 0.5, 0, 0.45, 0.9)));
  assert.ok(!rests(table, box(3, 0, 0.1, 0.1, 0, 0.9, 0.2)));
  assert.ok(!rests(table, box(0, 0, 0.3, 0.3, 0, 2, 0.3)));
});

test("bagian benda dicocokkan dengan bahan di katalog", () => {
  const c = catalog(), swaths: Swath[] = [
    { key: "Wood Cherry1|tex", name: "Wood Cherry1", color: "#ffffff", image: true, area: 0.4 }, { key: "*3|tex", name: "*3", color: "#ffffff", image: true, area: 0.1 },
    { key: "|#202020", name: "", color: "#202020", image: false, area: 0.2 }, { key: "|#cccccc", name: "", color: "#cccccc", image: false, area: 0.0001 }, { key: "|#ff0000", name: "", color: "#ff0000", image: false, area: 0.3 },
  ];
  const kind = { ...c.kinds[0], mats: [[0, 0.4], [3, 0.1], [1, 0.2]] as [number, number][] }, parts = matchParts(swaths, kind, c.mats);
  assert.deepEqual(parts.map((p) => p.mat), [0, null, 1, 3]);
  assert.deepEqual(parts[1].keys, ["|#ff0000"]); // tidak ada di katalog tetapi luas: tetap bisa diwarnai
  // Bidang tanpa bahan berwarna abu-abu bawaan pengekspor, bukan putih seperti di katalog.
  assert.equal(matchParts([{ key: "a", name: "", color: "#cccccc", image: false, area: 1 }], c.kinds[2], c.mats)[0].mat, 2);
});

test("warna satu bagian mengalahkan warna seluruh benda dan bisa dikembalikan sendiri", () => {
  const seat: Part = { mat: 0, keys: ["a", "b"], color: "#ffffff", image: true, area: 1 }, legs: Part = { mat: 1, keys: ["c"], color: "#000000", image: false, area: 1 }, all = [seat, legs];
  const whole = repaint(undefined, all, null, "#ff0000", true);
  assert.deepEqual(whole, [["", "#ff0000", true]]);
  const two = repaint(whole, all, legs, "#00ff00", false);
  assert.equal(paintAt(two, "c")![1], "#00ff00");
  assert.equal(paintAt(two, "b")![1], "#ff0000");
  const back = repaint(two, all, legs, null, false);
  assert.equal(paintAt(back, "c"), undefined);
  assert.equal(paintAt(back, "a")![1], "#ff0000");
  assert.equal(repaint(back, all, seat, null, false), undefined);
  assert.equal(edited({ paint: undefined }), null);
  assert.deepEqual(patched({ 1: { move: [1, 0, 0, 0] } }, [[1, null], [2, { paint: whole }]]), { 2: { paint: whole } });
});

test("perubahan ditulis dalam kalimat dan CSV", () => {
  assert.equal(moveText([0.3, 0.1, -0.4, -Math.PI / 4], "id"), "Dipindah 50 cm, naik 10 cm, diputar 45°");
  assert.equal(moveText([0, -0.05, 0, 0], "en"), "Down 5 cm");
  const c = catalog(), parts: Part[] = [{ mat: 0, keys: ["a", "b"], color: "#ffffff", image: true, area: 1 }];
  const csv = editsCsv(c, { 1: { move: [1.2, 0, -0.5, Math.PI / 6], paint: [["a", "#ff0000", true], ["b", "#ff0000", true]] } }, () => parts, "id");
  assert.match(csv, /\r\n1;Kursi;Lantai 1;Hall utama;120;50;0;30;Kayu ceri #FF0000;chair_01\r\n$/);
});

// Dua kursi dan satu daun pintu yang digabung per bahan, seperti di GLB hasil ekspor.
function scene() {
  const model = new THREE.Group(), wood = new THREE.MeshStandardMaterial({ name: "Wood_Cherry" }), at: number[] = [], ids: number[] = [], color: number[] = [];
  const add = (id: number, x: number, y: number, shade: number) => {
    const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed().translate(x, y, 0), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { at.push(p.getX(i), p.getY(i), p.getZ(i)); ids.push(id); color.push(shade, 0, 0); }
  };
  add(1, 0, 0.5, 1); add(1, 0, 1.5, 0); add(2, 3, 0.5, 1); add(0, 0, -5, 1);
  const g = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(at, 3)).setAttribute("_objek", new THREE.Uint16BufferAttribute(ids, 1)).setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  const mesh = new THREE.Mesh(g, wood);
  mesh.position.set(10, 0, 0);
  mesh.rotation.y = 0.3;
  model.userData.benda = raw();
  model.add(mesh);
  const inspector = createInspector({ renderer: { clippingPlanes: [] } as unknown as THREE.WebGLRenderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model });
  return { model, mesh, inspector, editor: createEditor(model, inspector) };
}
const above = (s: ReturnType<typeof scene>, x: number, z: number) => s.inspector.stock.probe(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0), 100, () => true);

test("benda dilepas dari mesh gabungan, dipindah, lalu kembali persis seperti semula", () => {
  const s = scene(), start = s.inspector.box(1)!, [x, , z] = start.center;
  near(start.size[1], 2);
  assert.equal(above(s, x, z)!.id, 1);
  s.editor.apply([[1, { move: [0, 0, 5, Math.PI / 2], paint: [["|#ff0000", "#00ff00", false]] }]]);
  const pieces = s.mesh.children as THREE.Mesh[];
  assert.equal(pieces.length, 2); // yang dicat dan yang tetap memakai bahan aslinya
  assert.deepEqual(pieces.map((o) => (o.material as THREE.MeshStandardMaterial).color.getHexString()).sort(), ["00ff00", "ffffff"]);
  assert.equal(above(s, x, z)!.point.y < -4, true); // tempat lamanya kosong
  assert.equal(above(s, x, z + 5)!.id, 1);
  near(s.inspector.box(1)!.center[2], z + 5);
  assert.equal(above(s, s.inspector.box(2)!.center[0], s.inspector.box(2)!.center[2])!.id, 2);
  // Indeks tabrakan yang dibangun saat bendanya tidak ada tetap menemukannya setelah dikembalikan.
  s.mesh.geometry.boundsTree = new MeshBVH(s.mesh.geometry, { indirect: true });
  s.editor.apply([[1, null]]);
  assert.equal(s.mesh.children.length, 0);
  assert.equal(above(s, x, z)!.id, 1);
  near(above(s, x, z)!.point.y, 2, 1e-4);
  assert.deepEqual(Array.from(s.mesh.geometry.index!.array), Array.from({ length: s.mesh.geometry.attributes.position.count }, (_, i) => i));
  assert.deepEqual(s.inspector.box(1), start);
});

test("bagian benda dikenali dari bahan dan warna titiknya", () => {
  const s = scene(), keys = () => s.editor.parts([1]).get(1)!.flatMap((p) => p.keys).sort();
  const before = keys();
  assert.ok(before.includes("|#ff0000"));
  s.editor.apply([[1, { paint: [["", "#0000ff", true]] }]]);
  assert.deepEqual(keys(), before);
});

test("seretan mouse hanya diambil mode pindah selama benda dipegang; selain itu milik kamera", () => {
  const s = scene(), start = s.inspector.box(1)!, camera = new THREE.PerspectiveCamera(50, 1);
  camera.position.set(start.center[0], 20, start.center[2] + 0.01);
  camera.lookAt(...start.center);
  // Bagian model tanpa nomor benda (nomor 0) bisa seluas bangunannya.
  const whole: Box = { center: [0, 0, 0], size: [200, 200, 200], angle: 0 };
  const inspector = { ...s.inspector, box: (id: number) => (id ? s.inspector.box(id) : whole), mark() {} };
  const heard: Record<string, (e: unknown) => void> = {}, was = { window: globalThis.window, cancelAnimationFrame: globalThis.cancelAnimationFrame };
  const deaf = { addEventListener() {}, removeEventListener() {} };
  Object.assign(globalThis, { window: deaf, cancelAnimationFrame() {} });
  try {
    const canvas = {
      parentElement: { ...deaf, addEventListener: (type: string, f: (e: unknown) => void) => { heard[type] = f; } },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 100, width: 100, height: 100 }), closest: () => null,
      classList: { add() {}, remove() {} }, focus() {}, setPointerCapture() {},
    };
    const mover = createMover({ canvas: canvas as unknown as HTMLCanvasElement, camera, inspector, editor: s.editor, unit: 1, quick: () => false, changed() {} });
    const taken = () => {
      let stopped = false;
      const e = { target: canvas, button: 0, pointerId: 1, clientX: 50, clientY: 50, preventDefault() {}, stopPropagation() { stopped = true; } };
      heard.pointerdown(e);
      heard.pointerup({ ...e });
      return stopped;
    };
    assert.equal(taken(), false); // belum pernah memindah apa pun
    mover.start(1, [], {}, () => {}, () => {});
    assert.equal(taken(), true);
    mover.stop();
    assert.equal(taken(), false); // benda terakhir yang dipindah tidak ikut menangkap seretan lagi
  } finally {
    Object.assign(globalThis, was);
  }
});

test("GLB tanpa data benda: mesh utuh dipindah walau geometrinya dipakai bersama", () => {
  const model = new THREE.Group(), g = new THREE.BoxGeometry(1, 1, 1), mat = new THREE.MeshStandardMaterial();
  for (const [name, x] of [["Kursi A", 0], ["Kursi B", 3]] as const) { const o = new THREE.Mesh(g, mat); o.name = name; o.position.x = x; model.add(o); }
  const inspector = createInspector({ renderer: { clippingPlanes: [] } as unknown as THREE.WebGLRenderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model }), editor = createEditor(model, inspector);
  const at = (x: number) => inspector.stock.probe(new THREE.Vector3(x, 50, 0), new THREE.Vector3(0, -1, 0), 100, () => true)?.id;
  assert.deepEqual([at(0), at(3), at(6)], [1, 2, undefined]);
  editor.apply([[1, { move: [6, 0, 0, 0], paint: [["", "#ff0000", true]] }]]);
  assert.deepEqual([at(0), at(3), at(6)], [undefined, 2, 1]);
  assert.equal(mat.color.getHexString(), "ffffff"); // bahan bersama tidak ikut berubah
  editor.apply([[1, null]]);
  assert.deepEqual([at(0), at(3), at(6)], [1, 2, undefined]);
});

test("perubahan disimpan per benda dan ikut terhapus bersama filenya", () => {
  const conn = openDb(":memory:");
  const client = Number(conn.prepare("INSERT INTO clients (name) VALUES ('Budi')").run().lastInsertRowid);
  const pid = createProject(conn, { agency: "WPB", clientId: client, title: "Rumah", kind: "proyek", year: 2026 }).id;
  const uid = Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A','a@x.id','x','WPB','staff')").run().lastInsertRowid);
  const fid = Number(conn.prepare("INSERT INTO files (project_id, object_key, name, mime, size_bytes, status, uploaded_by) VALUES (?,?,?,?,?,'ready',?)").run(pid, "k", "a.glb", "model/gltf-binary", 1, uid).lastInsertRowid);
  const move: [number, number, number, number] = [1, 0, 0, 0.5];
  assert.equal(writeModelEdits(conn, fid, uid, [[1, { move }], [2, { paint: [["", "#ff0000", true]] }]]), true);
  assert.equal(writeModelEdits(conn, fid, uid, [[1, null], [3, { move }]]), true);
  assert.deepEqual(readModelEdits(conn, fid), { 2: { paint: [["", "#ff0000", true]] }, 3: { move } });
  assert.equal(writeModelEdits(conn, fid, uid, Array.from({ length: 5001 }, (_, i) => [i + 1, { move }])), false);
  assert.equal(Object.keys(readModelEdits(conn, fid)).length, 2); // yang ditolak tidak tersimpan sebagian
  conn.prepare("UPDATE model_edits SET edit='{rusak' WHERE item=2").run();
  assert.deepEqual(readModelEdits(conn, fid), { 3: { move } });
  conn.prepare("DELETE FROM files WHERE id=?").run(fid);
  assert.equal(conn.prepare("SELECT count(*) FROM model_edits").pluck().get(), 0);
});

test("perubahan yang tidak sesuai bentuknya ditolak", () => {
  const ok = (v: unknown) => EditPatch.safeParse(v).success;
  assert.ok(ok([[1, { move: [0, 0, 0, 1] }], [2, null], [3, { paint: [["", "#AABBCC", false]] }]]));
  for (const bad of [null, [], [[0, null]], [[1.5, null]], [[70_000, null]], [[1, {}]], [[1, { move: [0, 0, 0] }]], [[1, { move: [0, 0, NaN, 0] }]], [[1, { move: [0, 5000, 0, 0] }]], [[1, { paint: [] }]],
    [[1, { paint: [["", "red", true]] }]], [[1, { paint: [["", "#ff0000;x", true]] }]], [[1, { paint: [["", "#ff0000", 1]] }]], [[1, { move: [0, 0, 0, 0], lain: 1 }]]]) assert.equal(ok(bad), false, JSON.stringify(bad));
});
