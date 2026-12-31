import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { openDb, createProject } from "../lib/db.ts";
import { addModelObject, HeightInput, madeState, makingFor, MAX_MODEL_OBJECTS, MAX_OBJECT_BYTES, modelsUsing, objectBytes, objectFile, ObjectInput, ObjectPatch, objectSources, PhotoInput, readModelObjects, removeModelObject, resizeModelObject, writeObjectEdits } from "../lib/modelObjects.ts";
import { createJob, inputFor, mediaModel } from "../lib/media.ts";
import type { MediaProvider } from "../lib/mediaProvider.ts";
import type { ObjectStore } from "../lib/storage.ts";
import { MAX_OBJECT_TRIANGLES, objectProblem } from "../lib/model3d.ts";
import { ADDED, createObjects, readObject, type At } from "../lib/ui/added3d.ts";
import { groups, kindOf, materialUse, present } from "../lib/ui/benda3d.ts";
import { movable } from "../lib/ui/edit3d.ts";
import { createEditor } from "../lib/ui/editor3d.ts";
import { createInspector } from "../lib/ui/inspect3d.ts";

function seed() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A','a@x.id','x','WPB','staff')").run().lastInsertRowid);
  const project = (title: string) => createProject(db, { agency: "WPB", clientId: c, title, kind: "proyek", year: 2026 }).id;
  const file = (projectId: number, name: string, status = "ready", size = 10) =>
    Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?,?,?,?,?,?)").run(projectId, name, `k/${projectId}/${name}`, "model/gltf-binary", size, status).lastInsertRowid);
  return { db, user, p1: project("Kafe"), p2: project("Taman"), file };
}
const at: At = [1, 0.2, -3, 0.5];

test("benda tambahan: hanya GLB siap pakai dari proyek yang sama, dengan batas jumlah dan ukuran", () => {
  const { db, user, p1, p2, file } = seed();
  const tour = file(p1, "kafe.glb"), other = file(p1, "tur-lain.glb"), statue = file(p1, "patung.glb");
  const add = (source: number) => addModelObject(db, tour, user, { source, name: "Patung", height: 2.5, at });
  for (const bad of [tour, file(p2, "asing.glb"), file(p1, "foto.png"), file(p1, "belum.glb", "pending"), file(p1, "besar.glb", "ready", MAX_OBJECT_BYTES + 1), 999]) assert.equal(add(bad).ok, false);
  const r = add(statue);
  assert.ok(r.ok);
  assert.deepEqual(readModelObjects(db, tour), [{ id: r.id, source: statue, name: "Patung", height: 2.5, at, edit: null }]);
  assert.deepEqual(readModelObjects(db, other), []);
  assert.deepEqual(modelsUsing(db, statue), ["kafe.glb"]);
  assert.deepEqual([...objectSources(db, p1)], [statue]);
  assert.equal(objectFile(db, tour, r.id), `k/${p1}/patung.glb`);
  assert.equal(objectFile(db, other, r.id), undefined, "lewat model lain tidak terbuka");
  for (let i = 1; i < MAX_MODEL_OBJECTS; i++) assert.ok(add(statue).ok);
  assert.equal(objectBytes(db, tour), 10, "file yang sama diunduh sekali");
  assert.equal(objectBytes(db, other), 0);
  assert.equal(add(statue).ok, false);
});

test("benda tambahan: file yang pasti ditolak penampil ketahuan sebelum diunggah", async () => {
  const glb = (count: number, more: object = {}) => {
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: "2.0" }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ count }], ...more }));
    const head = new DataView(new ArrayBuffer(20));
    [0x46546c67, 2, 20 + json.length, json.length, 0x4e4f534a].forEach((v, i) => head.setUint32(i * 4, v, true));
    return new Blob([head.buffer, json]);
  };
  assert.equal(await objectProblem(glb(MAX_OBJECT_TRIANGLES * 3)), null);
  assert.match((await objectProblem(glb(MAX_OBJECT_TRIANGLES * 3 + 3)))!, /terlalu rinci/);
  assert.match((await objectProblem(glb(3, { extensionsRequired: ["KHR_draco_mesh_compression"] })))!, /Draco/);
  assert.match((await objectProblem(new Blob(["bukan glb sama sekali, hanya teks"])))!, /bukan GLB/);
});

test("benda dari foto: segitiganya dibatasi, dan hanya pemintanya yang meletakkan hasilnya", async () => {
  const { db, user, p1, file } = seed();
  const other = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('B','b@x.id','x','WPB','staff')").run().lastInsertRowid);
  const tour = file(p1, "kafe.glb"), lain = file(p1, "tur-lain.glb");
  const photo = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?,'patung.jpg','k/foto','image/jpeg',10,'ready')").run(p1).lastInsertRowid);
  const store = { presignGet: async (k: string) => `https://bucket.test/${k}` } as unknown as ObjectStore;
  let sent: Record<string, unknown> = {};
  const provider = { has: () => true, estimate: async () => 0.3, submit: async (_e: string, input: Record<string, unknown>) => { sent = input; return { requestId: "t1", statusUrl: "tripo:t1", responseUrl: "tripo:t1", cancelUrl: "tripo:t1" }; } } as unknown as MediaProvider;
  const r = await createJob(db, store, provider, { projectId: p1, userId: user, model: "tripo-i23d", variant: "h31", prompt: "Model 3D dari patung.jpg", sourceFileId: photo, place: { file: tour, name: "Patung gajah", height: 2.5 } });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(sent.face_limit, 150_000);
  const place = { file: tour, name: "x", height: 1 };
  assert.equal((inputFor(mediaModel("tripo-i23d")!, "x", { variant: "p2", place }, "https://b/x.png") as Record<string, unknown>).face_limit, undefined, "seri P sudah kecil");
  assert.equal((inputFor(mediaModel("tripo-i23d")!, "x", { variant: "h31" }, "https://b/x.png") as Record<string, unknown>).face_limit, undefined, "Generate 3D biasa tidak berubah");

  assert.deepEqual(makingFor(db, tour, user), [{ id: r.id, name: "Patung gajah", height: 2.5 }]);
  assert.deepEqual([makingFor(db, tour, other), makingFor(db, lain, user)], [[], []]);
  assert.deepEqual(madeState(db, tour, user, r.id), { at: "busy" });
  assert.equal(madeState(db, tour, other, r.id), undefined);
  assert.equal(madeState(db, lain, user, r.id), undefined);
  const glb = file(p1, "Patung gajah (AI 1).glb");
  db.prepare("UPDATE media_jobs SET status='done', file_id=? WHERE id=?").run(glb, r.id);
  assert.deepEqual(madeState(db, tour, user, r.id), { at: "done", source: { id: glb, name: "Patung gajah (AI 1).glb", bytes: 10 } });
  assert.deepEqual(makingFor(db, tour, user), []);
  assert.ok(objectSources(db, p1).has(glb), "hasilnya tidak menggantikan model yang tampil");
  db.prepare("UPDATE media_jobs SET status='failed', error='Gagal' WHERE id=?").run(r.id);
  assert.deepEqual(madeState(db, tour, user, r.id), { at: "failed", error: "Gagal" });
  assert.equal(PhotoInput.safeParse({ photo, name: " ", height: 2.5, variant: "h31" }).success, false);
  assert.equal(PhotoInput.safeParse({ photo, name: "Patung", height: 0, variant: "h31" }).success, false);
});

test("benda tambahan: tinggi, letak, dan hapus hanya berlaku lewat modelnya sendiri", () => {
  const { db, user, p1, file } = seed();
  const tour = file(p1, "kafe.glb"), other = file(p1, "tur-lain.glb"), statue = file(p1, "patung.glb");
  const r = addModelObject(db, tour, user, { source: statue, name: "Patung", height: 2.5, at });
  assert.ok(r.ok);
  const move: At = [1, 0, 0, 0];
  writeObjectEdits(db, other, user, [[r.id, { move }]]);
  assert.equal(readModelObjects(db, tour)[0].edit, null);
  writeObjectEdits(db, tour, user, [[r.id, { move }], [999, { move }]]);
  assert.deepEqual(readModelObjects(db, tour)[0].edit, { move });
  assert.equal(resizeModelObject(db, other, user, r.id, 3), false);
  assert.equal(resizeModelObject(db, tour, user, r.id, 3), true);
  assert.deepEqual([readModelObjects(db, tour)[0].height, readModelObjects(db, tour)[0].edit], [3, { move }]);
  assert.equal(removeModelObject(db, other, r.id), false);
  assert.equal(removeModelObject(db, tour, r.id), true);
  assert.deepEqual(readModelObjects(db, tour), []);
  assert.ok(addModelObject(db, tour, user, { source: statue, name: "Patung", height: 2.5, at }).ok);
  db.prepare("DELETE FROM files WHERE id=?").run(tour);
  assert.equal(db.prepare("SELECT count(*) FROM model_objects").pluck().get(), 0);
});

test("masukan benda tambahan yang tidak sesuai ditolak", () => {
  const good = { source: 1, name: " Patung\n gajah ", height: 2.5, at };
  assert.equal(ObjectInput.parse(good).name, "Patung gajah");
  for (const bad of [{ name: "  " }, { name: "x".repeat(81) }, { height: 0 }, { height: 101 }, { height: NaN }, { at: [0, 0, 0] }, { at: [0, 0, 5000, 0] }, { source: 1.5 }, { lain: 1 }]) assert.equal(ObjectInput.safeParse({ ...good, ...bad }).success, false, JSON.stringify(bad));
  assert.equal(HeightInput.safeParse("2").success, false);
  assert.ok(ObjectPatch.safeParse([[1, null]]).success);
  assert.equal(ObjectPatch.safeParse([[0, null]]).success, false);
});

// GLB contoh: kotak 2 × 4 × 1 m yang tidak berdiri di titik nol dan dibungkus simpul berskala.
const statue = () => {
  const root = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 1).translate(5, 1, 7), new THREE.MeshStandardMaterial({ color: 0x884422, name: "Batu" }));
  root.scale.setScalar(0.5);
  root.add(mesh);
  return root;
};
const near = (a: ArrayLike<number>, b: number[]) => b.forEach((v, i) => assert.ok(Math.abs(a[i] - v) < 1e-3, `${[...Array.from(a)]} ≠ ${b}`));

test("benda tambahan mengikuti tinggi yang diminta, bisa dipindah, diubah tingginya, dan dihapus", async () => {
  const model = new THREE.Group(), floor = new THREE.Mesh(new THREE.BoxGeometry(20, 0.1, 20).translate(0, -0.05, 0), new THREE.MeshStandardMaterial());
  floor.name = "Lantai";
  model.add(floor);
  const inspector = createInspector({ renderer: { clippingPlanes: [] } as unknown as THREE.WebGLRenderer, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), model }), editor = createEditor(model, inspector);
  let loads = 0;
  const objects = createObjects({ model, inspector, editor, load: async () => { loads++; return statue(); } });
  assert.deepEqual(await objects.ready("a"), [0.5, 0.25]);
  const [a, b] = [await objects.add({ src: "a", name: "Patung", height: 2, at: [3, 0, 0, 0] }), await objects.add({ src: "a", name: "Patung", height: 1, at: [-3, 0, 0, 0] })];
  assert.deepEqual([a, b, loads], [2, 3, 1]); // satu file cukup diunduh sekali
  near(inspector.box(a)!.size, [1, 2, 0.5]);
  near(inspector.box(a)!.center, [3, 1, 0]);
  const c = inspector.catalog;
  assert.deepEqual([kindOf(c, a).size, kindOf(c, b).size], [[100, 50, 200], [50, 25, 100]]);
  assert.ok(movable(c, a) && c.cats.includes(ADDED));
  assert.equal(materialUse(c).find((u) => u.items.includes(a))!.items.length, 2);

  const top = (x: number) => inspector.stock.probe(new THREE.Vector3(x, 50, 0), new THREE.Vector3(0, -1, 0), 100, () => true);
  const edit = { move: [2, 0, 0, 0] as At, paint: [["", "#ff0000", true] as [string, string, boolean]] };
  editor.apply([[a, edit]]);
  assert.deepEqual([top(3)?.id, top(5)?.id], [1, a]);
  objects.refit(a, { height: 4 }, edit);
  assert.deepEqual([top(5)?.id, Math.round(top(5)!.point.y * 1e3)], [a, 4000]);
  near(inspector.box(a)!.center, [5, 2, 0]);
  editor.apply([[a, null]]);
  assert.deepEqual([top(3)?.id, top(5)?.id], [a, 1]);
  objects.refit(a, { at: [0, 0, 0, Math.PI / 2] }, undefined);
  assert.deepEqual([top(0)?.id, top(3)?.id], [a, 1]);

  editor.apply([[a, edit]]);
  objects.remove(a);
  const left = inspector.catalog;
  assert.deepEqual([top(0)?.id, top(2)?.id, top(-3)?.id], [1, 1, b]); // nomor benda lain tidak bergeser
  assert.deepEqual(present(left).map((it) => it.id), [1, b]);
  assert.equal(movable(left, a), false);
  assert.deepEqual(groups(left, {}, "id").flatMap((g) => g.items), [1, b]);
  assert.equal(model.children.length, 2);
});

test("GLB tanpa bentuk atau tanpa tinggi ditolak dengan pesan", () => {
  assert.throws(() => readObject(new THREE.Group()), /tidak berisi/);
  const flat = new THREE.Group();
  flat.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial()));
  assert.throws(() => readObject(flat), /tidak punya tinggi/);
});
