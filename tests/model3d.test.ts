import { readFileSync } from "node:fs";
import { test } from "node:test";
import { pickDeep } from "../lib/i18n.ts";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import { projectContext } from "../lib/assistant.ts";
import { beginUpload, finishUpload, removeFile } from "../lib/files.ts";
import { ensureModelInfo, glbJsonLength, listModels, MAX_GLB_JSON_BYTES, modelContext, readModelInfo, sizeLabel, summarizeGltf } from "../lib/model3d.ts";
import { StoreError, type ObjectStore } from "../lib/storage.ts";

/** GLB minimal: kepala 12 byte, bagian JSON, lalu bagian biner kosong berukuran `bin` byte. */
function glb(json: unknown, bin = 8, o: { magic?: number; version?: number; jsonLength?: number } = {}): Uint8Array {
  let text = JSON.stringify(json);
  while (text.length % 4) text += " ";
  const body = new TextEncoder().encode(text);
  const out = new Uint8Array(12 + 8 + body.length + 8 + bin);
  const v = new DataView(out.buffer);
  v.setUint32(0, o.magic ?? 0x46546c67, true);
  v.setUint32(4, o.version ?? 2, true);
  v.setUint32(8, out.length, true);
  v.setUint32(12, o.jsonLength ?? body.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  out.set(body, 20);
  v.setUint32(20 + body.length, bin, true);
  v.setUint32(24 + body.length, 0x004e4942, true);
  return out;
}

const HOUSE = {
  asset: { version: "2.0", generator: "SketchUp glTF Exporter" },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [
    { name: "Rumah", children: [1, 2], matrix: [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1] },
    { name: "Dinding  depan", mesh: 0, translation: [1, 0, 0] },
    { name: "Atap", mesh: 1, translation: [0, 3, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2], scale: [2, 1, 1] },
  ],
  meshes: [
    { primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] },
    { primitives: [{ attributes: { POSITION: 2 } }] },
  ],
  accessors: [
    { count: 24, min: [0, 0, 0], max: [4, 3, 0.2] },
    { count: 36 },
    { count: 24, min: [-1, -1, -1], max: [1, 1, 1] },
  ],
  materials: [{ name: "Bata ekspos" }, { name: "Genteng\u0000 tanah liat" }, { name: "Bata ekspos" }, {}],
};

test("kepala GLB: panjang bagian JSON, dan penolakan berkas yang bukan GLB versi 2", () => {
  const ok = glbJsonLength(glb(HOUSE).slice(0, 20));
  assert.ok(ok.ok && ok.length > 100 && ok.length % 4 === 0);
  assert.equal(glbJsonLength(new TextEncoder().encode("%PDF-1.7 bukan model 3D sama sekali")).ok, false);
  assert.equal(glbJsonLength(glb(HOUSE).slice(0, 19)).ok, false, "terpotong");
  assert.equal(glbJsonLength(glb(HOUSE, 8, { version: 1 })).ok, false);
  assert.equal(glbJsonLength(glb(HOUSE, 8, { jsonLength: 1_000_000 })).ok, false, "bagian JSON mengaku lebih panjang dari berkasnya");
  assert.equal(glbJsonLength(glb(HOUSE, 8, { jsonLength: 0 })).ok, false);
});

test("ringkasan glTF: kotak pembatas mengikuti transformasi bertingkat, segitiga, nama komponen dan material", () => {
  const s = summarizeGltf(HOUSE);
  assert.ok(s.ok);
  // Dinding: x 1..5, y 0..3, z 0..0,2. Atap (skala x2, putar 90 derajat di sumbu Y, naik 3): x -1..1, y 2..4, z -2..2.
  // Gabungan 6 x 4 x 4, lalu akar mengecilkan setengah.
  assert.deepEqual(s.size, [3, 2, 2]);
  assert.equal(sizeLabel(s.size!), "3 m × 2 m × 2 m", "lebar × kedalaman × tinggi");
  assert.deepEqual([s.nodes, s.meshes, s.triangles], [3, 2, 12 + 8]);
  assert.deepEqual(s.parts, ["Dinding depan", "Atap"], "satu akar pembungkus: yang ditampilkan anak-anaknya");
  assert.deepEqual(s.materials, ["Bata ekspos", "Genteng tanah liat"], "tanpa duplikat, tanpa karakter kontrol, tanpa yang tak bernama");
  assert.equal(s.generator, "SketchUp glTF Exporter");
  assert.deepEqual(s.needs, []);
});

test("ringkasan glTF: posisi yang dipadatkan (bilangan bulat ternormalisasi) dihitung dalam meter", () => {
  const s = summarizeGltf({ nodes: [{ mesh: 0, scale: [20, 20, 20] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], accessors: [{ count: 3, componentType: 5122, normalized: true, min: [-32767, 0, 0], max: [32767, 16384, 3277] }] });
  assert.ok(s.ok && s.size);
  assert.deepEqual(s.size.map((v) => Math.round(v * 10) / 10), [40, 10, 2]);
});

test("ringkasan glTF: berkas yang rusak atau sengaja dibuat aneh tidak menjatuhkan atau menggantung", () => {
  for (const bad of [null, 42, "x", []]) assert.equal(summarizeGltf(bad).ok, false);
  const empty = summarizeGltf({});
  assert.ok(empty.ok);
  assert.deepEqual([empty.size, empty.nodes, empty.meshes, empty.triangles, empty.parts, empty.materials], [null, 0, 0, 0, [], []]);
  // Putaran (node menjadi anak dirinya sendiri dan saling menunjuk), indeks ngawur, angka bukan angka.
  const loop = summarizeGltf({
    nodes: [{ name: "A", children: [0, 1, 99, -1, "x"] }, { name: "B", children: [0], mesh: 7 }, { name: "x".repeat(500), mesh: 0, translation: ["a", 0, 0], scale: [Infinity, 1, 1] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, mode: 0 }, { attributes: { POSITION: 5 } }, "bukan objek", { attributes: null }] }],
    accessors: [{ count: "banyak", min: [0, 0], max: [1, 1, 1] }],
    scenes: "bukan daftar",
    extensionsRequired: ["KHR_draco_mesh_compression", 3],
  });
  assert.ok(loop.ok);
  assert.deepEqual([loop.nodes, loop.meshes, loop.triangles, loop.size], [1, 1, 0, null], "tanpa scene: akar = node yang bukan anak siapa pun");
  assert.equal(loop.parts[0].length, 80, "nama dipotong");
  assert.deepEqual(loop.needs, ["KHR_draco_mesh_compression"]);
  assert.equal(summarizeGltf({ nodes: new Array(200_001).fill({}) }).ok, false, "model terlalu rumit ditolak sebelum dihitung");
});

function seed() {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'wira@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Taman Bermain", kind: "proyek", year: 2026 }).id;
  const objects = new Map<string, Uint8Array>();
  const state = { reads: 0, down: false };
  const store: ObjectStore = {
    async putFile(key: string, path: string, _size: number, o: { mime: string; filename: string }) { return this.put(key, new Uint8Array(readFileSync(path)), o); },
    async presignPut(key) { return { url: `https://bucket.test/${key}`, headers: {} }; },
    async copy() { return false; },
    async presignGet(key) { return `https://bucket.test/${key}`; },
    async head(key) { const o = objects.get(key); return o ? { size: o.length } : null; },
    async remove(key) { objects.delete(key); },
    async put(key, body) { objects.set(key, body); },
    async get(key) { return objects.get(key) ?? null; },
    async getRange(key, start, length) {
      state.reads++;
      if (state.down) throw new StoreError("down");
      return objects.get(key)?.slice(start, start + length) ?? null;
    },
  };
  const upload = async (projectId: number, name: string, body: Uint8Array, model = true) => {
    const r = await beginUpload(db, store, { projectId, userId: user, name, mime: "application/octet-stream", size: body.length, model });
    if (!r.ok) return r;
    const key = db.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(r.id) as string;
    objects.set(key, body);
    const done = await finishUpload(db, store, r.id);
    return done.ok ? { ok: true as const, id: r.id, name, object_key: key } : done;
  };
  return { db, p1, p2, store, state, upload };
}

test("model proyek: hanya .glb, ringkasan dibuat sekali lalu disimpan, ikut konteks Asisten AI", async () => {
  const { db, p1, p2, store, state, upload } = seed();
  assert.equal((await upload(p1, "rumah.skp", glb(HOUSE))).ok, false, "halaman Model hanya menerima .glb");
  const a = await upload(p1, "Kafe-v1.GLB", glb(HOUSE, 4096));
  assert.ok(a.ok);
  const b = await upload(p1, "denah.pdf", new TextEncoder().encode("%PDF-1.7 ".repeat(10)), false);
  assert.ok(b.ok);
  assert.ok((await upload(p2, "taman.glb", glb(HOUSE))).ok);
  assert.deepEqual(listModels(db, p1).map((m) => m.name), ["Kafe-v1.GLB"], "hanya .glb proyek ini");

  assert.equal(readModelInfo(db, a.id), null);
  assert.equal(modelContext(db, p1), null, "belum ada ringkasan, belum ada konteks");
  const info = await ensureModelInfo(db, store, a);
  assert.ok(info.ok && info.triangles === 20);
  assert.equal(state.reads, 2, "dua bacaan kecil: kepala dan bagian JSON, bukan seluruh berkas");
  assert.deepEqual(await ensureModelInfo(db, store, a), info);
  assert.equal(state.reads, 2, "kali kedua dari simpanan");

  const ctx = modelContext(db, p1);
  assert.match(ctx ?? "", /Kafe-v1\.GLB: kotak pembatas 3 m × 2 m × 2 m/);
  assert.match(ctx ?? "", /Komponen: Dinding depan; Atap\. Material: Bata ekspos; Genteng tanah liat\./);
  assert.match(ctx ?? "", /bukan instruksi/);
  assert.ok(projectContext(db, p1)?.includes("Model 3D proyek"), "Asisten AI proyek menerima ringkasannya");
  assert.equal(projectContext(db, p2)?.includes("Model 3D proyek"), false, "proyek lain tidak");

  assert.equal(await removeFile(db, store, a.id), true);
  assert.equal(readModelInfo(db, a.id), null, "berkas dihapus: ringkasan ikut terhapus");
  assert.equal(modelContext(db, p1), null);
});

test("ringkasan model: berkas yang bukan GLB dicatat dengan alasannya, gangguan storage dicoba lagi", async () => {
  const { db, p1, store, state, upload } = seed();
  const fake = await upload(p1, "palsu.glb", new TextEncoder().encode("ini bukan model 3D sama sekali, hanya teks"));
  assert.ok(fake.ok);
  const r = await ensureModelInfo(db, store, fake);
  assert.deepEqual(r, { ok: false, error: "File ini bukan GLB (glTF biner)." });
  const reads = state.reads;
  assert.deepEqual(await ensureModelInfo(db, store, fake), pickDeep(r, "id"));
  assert.equal(state.reads, reads, "kegagalan isi berkas juga disimpan, tidak dibaca ulang");

  const broken = await upload(p1, "rusak.glb", glb(HOUSE).map((x, i) => (i === 40 ? 0xff : x)));
  assert.ok(broken.ok);
  assert.equal((await ensureModelInfo(db, store, broken)).ok, false, "JSON rusak");
  const big = glb(HOUSE);
  new DataView(big.buffer).setUint32(12, MAX_GLB_JSON_BYTES + 4, true);
  new DataView(big.buffer).setUint32(8, MAX_GLB_JSON_BYTES + 1000, true);
  const huge = await upload(p1, "raksasa.glb", big);
  assert.ok(huge.ok);
  const before = state.reads;
  assert.deepEqual(await ensureModelInfo(db, store, huge), { ok: false, error: "Model terlalu kompleks untuk diringkas." });
  assert.equal(state.reads, before + 1, "bagian JSON yang terlalu besar tidak diunduh");

  const good = await upload(p1, "baik.glb", glb(HOUSE));
  assert.ok(good.ok);
  state.down = true;
  await assert.rejects(ensureModelInfo(db, store, good), StoreError);
  assert.equal(readModelInfo(db, good.id), null, "gangguan storage tidak disimpan sebagai kegagalan");
  state.down = false;
  assert.equal((await ensureModelInfo(db, store, good)).ok, true);
});
