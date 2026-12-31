import { test } from "node:test";
import assert from "./assertId.ts";
import sharp from "sharp";
import { createProject, openDb } from "../lib/db.ts";
import { boardRatio, buildSheet, checkSheets, LABEL_MAX, LOOK_MAX, type Material, MAX_MATERIALS, readReference, teamPhotos, usableMaterials } from "../lib/materialBoard.ts";
import { CATALOG_NAMES, MATERIAL_CATALOG } from "../lib/materialCatalog.ts";
import { boardFeed } from "../lib/moodboard.ts";
import { MAX_PROMPT } from "../lib/media.ts";
import type { ObjectStore } from "../lib/storage.ts";

const mat = (label: string, look: string, o: Partial<Material> = {}): Material => ({ label, look, catalog: null, from: "permintaan", photo: null, ...o });
const roster = mat("Bata roster", "terracotta", { catalog: "Bata roster" });

test("papan material: contoh material berlabel, bentuk dari katalog, bukan gambar ruang", () => {
  const { prompt: p, photos, materials } = buildSheet({ background: "warm off-white", materials: [roster, mat("Lampu", "small brass pendant", { from: "brand" })] }, 0)!;
  assert.match(p, /exactly 2 material samples on a plain warm off-white background/);
  assert.match(p, /1\. "BATA ROSTER": terracotta; ventilation breeze blocks [^\n]*open geometric cut-out[^\n]*\n2\. "LAMPU": small brass pendant\n/);
  assert.match(p, /No other samples, room, building/);
  assert.doesNotMatch(p, /picture/);
  assert.deepEqual([photos, materials], [[], [{ label: "BATA ROSTER", from: "permintaan" }, { label: "LAMPU", from: "brand" }]]);
});

test("papan material: label ganda, kosong, dan tanda kutip dibersihkan; tanpa material ditolak", () => {
  const { prompt: p } = buildSheet({ background: "cream", materials: [roster, mat(" bata  ROSTER ", "duplicate"), mat('Kain "linen"', 'coarse\n"cream" weave'), mat("Cat", " ")] }, 0)!;
  assert.match(p, /exactly 2 /);
  assert.match(p, /2\. "KAIN LINEN": coarse cream weave\n/);
  assert.doesNotMatch(p, /duplicate|"CAT"/);
  assert.equal(buildSheet({ background: "cream", materials: [mat("", "x")] }, 0), null);
});

test("papan material: usulan AI hanya melengkapi, asal dari foto harus menunjuk foto yang ada", () => {
  const tip = (n: number) => mat(`Usulan ${n}`, "x", { from: "usulan" });
  const labels = (xs: Material[], photos = 0) => usableMaterials(xs, photos).map((x) => x.label);
  assert.deepEqual(labels([tip(1), tip(2), tip(3), tip(4), mat("Satu", "x"), mat("Dua", "x", { from: "proyek" })]), ["SATU", "DUA", "USULAN 1", "USULAN 2", "USULAN 3"]);
  assert.deepEqual(labels([...["a", "b", "c", "d", "e", "f"].map((l) => mat(l, "x")), tip(1)]), ["A", "B", "C", "D", "E", "F"]);
  const [ada, tidak] = usableMaterials([mat("Ada", "x", { from: "foto", photo: 2 }), mat("Tidak", "x", { from: "foto", photo: 3 })], 2);
  assert.deepEqual([ada.from, ada.photo, tidak.from, tidak.photo], ["foto", 2, "usulan", null]);
});

test("papan material: hanya foto yang dipakai yang dikirim, nomornya mengikuti urutan kirim", () => {
  const plan = { background: "cream", materials: [mat("Teraso", "grey", { from: "foto", photo: 3 }), mat("Rotan", "natural", { from: "foto", photo: 2 })] };
  const s = buildSheet(plan, 3)!;
  assert.deepEqual(s.photos, [2, 3]);
  assert.match(s.prompt, /"TERASO" \(same material as in picture 2\): grey\n2\. "ROTAN" \(same material as in picture 1\)/);
  assert.match(s.prompt, /Attached pictures are material references only/);
  assert.deepEqual(buildSheet(plan, 3, true)!.photos, [1, 2, 3], "lampiran selalu ikut");
});

test("papan material: jawaban terpanjang tetap muat dan aturan label tidak terpotong", () => {
  for (const photo of [1, null]) {
    const materials = Array.from({ length: 12 }, (_, i) => mat(`${i} ${"kata ".repeat(20)}`, "textured surface ".repeat(40), { catalog: "Bata roster", photo }));
    const { prompt: p } = buildSheet({ background: "warm ".repeat(40), materials }, 1)!;
    assert.ok(p.length <= MAX_PROMPT, String(p.length));
    assert.match(p, new RegExp(`exactly ${MAX_MATERIALS} `));
    assert.match(p, /No other text, numbers, logo or watermark\.$/);
    const rows = [...p.matchAll(/^\d+\. "([^"]+)"[^:]*: (.+)$/gm)];
    assert.equal(rows.length, MAX_MATERIALS);
    for (const [, label, look] of rows) assert.ok(label.length <= LABEL_MAX && look.length >= 40, `${label}: ${look}`);
  }
});

test("katalog material: nama tidak ganda, muat sebagai label, dan bentuknya ringkas", () => {
  assert.equal(new Set(CATALOG_NAMES.map((n) => n.toLowerCase())).size, CATALOG_NAMES.length);
  for (const x of MATERIAL_CATALOG) assert.ok(x.name.length <= LABEL_MAX && x.form.length <= LOOK_MAX, `${x.name} ${x.form.length}`);
});

test("papan material: hasil diperiksa sekali; gagal memeriksa tidak mengubah hasil", async () => {
  const { db, p1, p2, store, file } = await seed();
  const a = file("a");
  const user = Number(db.prepare("INSERT INTO users (name,email,password_hash,agency,role) VALUES ('U','u@x','x','WPB','staff')").run().lastInsertRowid);
  const job = (params: object) => Number(db.prepare("INSERT INTO media_jobs (project_id,user_id,kind,model,prompt,params,est_usd,status,board,file_id,finished_at) VALUES (?,?,'image','nb3','x',?,0,'done',1,?,datetime('now'))").run(p1, user, JSON.stringify(params), a).lastInsertRowid);
  const materials = [{ label: "TERASO", from: "foto" }];
  const one = job({ sheet: true, materials }), edit = job({ sheet: true });
  const check = (id: number) => JSON.parse(db.prepare("SELECT params FROM media_jobs WHERE id=?").pluck().get(id) as string).check;
  let calls = 0;
  const run = (issues: () => string[], project = p1) => checkSheets(db, store, project, async (_f, m) => { calls++; assert.deepEqual(m, materials); return issues(); });
  await run(() => [], p2);
  await run(() => ["Label  salah\neja.", " ", "b", "c", "d"]);
  await run(() => ["lagi"]);
  assert.deepEqual([calls, check(one), check(edit)], [1, ["Label salah eja.", "b", "c"], undefined]);
  const two = job({ sheet: true, materials });
  const log = console.error;
  console.error = () => {};
  try {
    await run(() => { throw new Error("AI mati"); });
  } finally {
    console.error = log;
  }
  assert.deepEqual(check(two), []);
  assert.deepEqual(boardFeed(db, p1).flatMap((e) => (e.t === "gen" ? [[e.materials.length, e.check.length]] : [])).sort(), [[0, 0], [1, 0], [1, 3]]);
});

test("papan material: foto tim terbaru dibaca, gambar AI dan berkas biasa tidak", async () => {
  const { db, p1, p2, file } = await seed();
  const [x, y, ai, biasa, besar] = [file("a"), file("b"), file("c"), file("d"), file("e", 41 * 1024 * 1024)];
  db.prepare(`UPDATE files SET board=1 WHERE id IN (${[x, y, ai, besar].join()})`).run();
  const user = Number(db.prepare("INSERT INTO users (name,email,password_hash,agency,role) VALUES ('U','u@x','x','WPB','staff')").run().lastInsertRowid);
  db.prepare("INSERT INTO media_jobs (project_id,user_id,kind,model,prompt,params,est_usd,status,board,file_id) VALUES (?,?,'image','nb3','x','{}',0,'done',1,?)").run(p1, user, ai);
  assert.deepEqual(teamPhotos(db, p1, 4), [y, x], String(biasa));
  assert.deepEqual([teamPhotos(db, p1, 1), teamPhotos(db, p2, 4)], [[y], []]);
});

test("papan material: rasio bawaan potret di semua model, pilihan pengguna menang", () => {
  for (const k of ["nb3", "sdr5", "nb3-edit", "sdr5-edit"]) {
    assert.equal(boardRatio(k, null), "3:4", k);
    assert.equal(boardRatio(k, "16:9"), "16:9", k);
  }
  assert.equal(boardRatio("nb3-edit", "4:5"), "4:5");
  assert.equal(boardRatio("sdr5-edit", "4:5"), "3:4", "Seedream tanpa 4:5");
});

async function seed() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const project = (title: string) => createProject(db, { agency: "WPB", clientId: c, title, kind: "proyek", year: 2026 }).id;
  const p1 = project("Vila"), p2 = project("Lain");
  const objects = new Map<string, Uint8Array>([["a", await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#a43" } }).png().toBuffer()], ["b", new Uint8Array([1, 2, 3])]]);
  const store = { get: async (k: string) => objects.get(k) ?? null } as unknown as ObjectStore;
  const file = (key: string, size = 10) => Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'x', ?, 'image/png', ?, 'ready')").run(p1, key, size).lastInsertRowid);
  return { db, p1, p2, store, file };
}

test("papan material: gambar acuan dikecilkan, hanya dari proyek ini", async () => {
  const { db, p1, p2, store, file } = await seed();
  const a = file("a"), rusak = file("b"), hilang = file("c"), besar = file("d", 41 * 1024 * 1024);
  const r = await readReference(db, store, p1, a);
  assert.ok(r.ok);
  const meta = await sharp(r.file.data).metadata();
  assert.deepEqual([r.file.mime, meta.format, meta.width, meta.height], ["image/jpeg", "jpeg", 1200, 600]);
  assert.equal((await readReference(db, store, p2, a)).ok, false, "proyek lain");
  const log = console.error;
  console.error = () => {};
  try {
    for (const id of [rusak, hilang, besar]) assert.equal((await readReference(db, store, p1, id)).ok, false);
  } finally {
    console.error = log;
  }
});
