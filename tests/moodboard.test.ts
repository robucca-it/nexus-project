import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { beginUpload, finishUpload, listFiles } from "../lib/files.ts";
import { MAX_BOARD_NOTES, addBoardNote, boardBrief, boardImages, boardJobs, boardNotes, cleanUrl, MAX_BRIEF_NOTES, deleteBoardNote, insertConcepts } from "../lib/moodboard.ts";
import type { ObjectStore } from "../lib/storage.ts";

function seed() {
  const db = openDb(":memory:");
  const wira = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira','w@test.id','x','WPB','staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Taman Bermain", kind: "proyek", year: 2026 }).id;
  const objects = new Map<string, number>();
  const store: ObjectStore = {
    async putFile(key: string, path: string, _size: number, o: { mime: string; filename: string }) { return this.put(key, new Uint8Array(readFileSync(path)), o); },
    async presignPut(key) { return { url: `https://bucket.test/${key}`, headers: {} }; },
    async copy() { return false; },
    async presignGet(key) { return `https://bucket.test/${key}`; },
    async head(key) { const size = objects.get(key); return size === undefined ? null : { size }; },
    async remove(key) { objects.delete(key); },
    async put(key, body) { objects.set(key, body.length); },
    async get() { return null; },
    async getRange() { return null; },
  };
  return { db, wira, p1, p2, store, objects };
}

test("tautan referensi: hanya http(s), dinormalkan", () => {
  assert.deepEqual(cleanUrl(" https://id.pinterest.com/pin/123/ "), { ok: true, url: "https://id.pinterest.com/pin/123/" });
  assert.deepEqual(cleanUrl("http://contoh.id"), { ok: true, url: "http://contoh.id/" });
  assert.deepEqual(cleanUrl(""), { ok: true, url: null });
  assert.deepEqual(cleanUrl(null), { ok: true, url: null });
  for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd", "pinterest.com/pin/1", "//contoh.id", "https://user:pw@contoh.id/", "https://", `https://a.id/${"x".repeat(2000)}`])
    assert.deepEqual(cleanUrl(bad), { ok: false }, bad);
});

test("catatan moodboard: validasi, urutan, terikat pada proyeknya", () => {
  const { db, wira, p1, p2 } = seed();
  assert.equal(addBoardNote(db, p1, wira, { title: "  ", body: "isi", url: null }).ok, false);
  assert.equal(addBoardNote(db, p1, wira, { title: "Ref", body: null, url: "javascript:alert(1)" }).ok, false);
  assert.equal(boardNotes(db, p1).length, 0, "yang ditolak tidak tersimpan");
  assert.ok(addBoardNote(db, p1, wira, { title: " Fasad  kaca\nlengkung ", body: "Baris 1\r\n\r\n\r\n\r\nBaris   2", url: null }).ok);
  assert.ok(addBoardNote(db, p1, wira, { title: "Kafe industrial", body: null, url: "https://contoh.id/ref?a=1" }).ok);
  const notes = boardNotes(db, p1);
  assert.deepEqual(notes.map((n) => [n.title, n.body, n.url, n.author, n.ai_generated]), [
    ["Kafe industrial", null, "https://contoh.id/ref?a=1", "Wira", 0],
    ["Fasad kaca lengkung", "Baris 1\n\nBaris 2", null, "Wira", 0],
  ]);
  assert.equal(boardNotes(db, p2).length, 0);
  assert.equal(deleteBoardNote(db, p2, notes[0].id), false, "tidak bisa dihapus lewat proyek lain");
  assert.equal(deleteBoardNote(db, p1, notes[0].id), true);
  assert.equal(boardNotes(db, p1).length, 1);
  db.prepare("DELETE FROM projects WHERE id=?").run(p1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM moodboard_notes").pluck().get(), 0, "ikut terhapus bersama proyek");
});

test("arah konsep dari AI: jadi catatan berlabel AI, dibatasi, tanpa tautan", () => {
  const { db, wira, p1 } = seed();
  const d = (name: string) => ({ name, mood: "Hangat dan terbuka.\nBanyak cahaya alami.", materials: ["kayu jati", " ", "beton ekspos"], colors: ["terakota", "krem"], keywords: ["warm cafe interior"] });
  assert.deepEqual(insertConcepts(db, p1, wira, [d("Tropis hangat"), { ...d(""), name: " " }, d("Industrial ringan")]), { ok: true, items: 2 });
  const notes = boardNotes(db, p1);
  assert.deepEqual(notes.map((n) => [n.title, n.ai_generated, n.url]), [["Arah konsep: Industrial ringan", 1, null], ["Arah konsep: Tropis hangat", 1, null]]);
  assert.equal(notes[0].body, "Hangat dan terbuka.\nBanyak cahaya alami.\nMaterial: kayu jati, beton ekspos\nWarna: terakota, krem\nKata kunci referensi: warm cafe interior");
  assert.equal(insertConcepts(db, p1, wira, []).ok, false);
  const ins = db.prepare("INSERT INTO moodboard_notes (project_id, title) VALUES (?, 'x')");
  for (let i = boardNotes(db, p1).length; i < MAX_BOARD_NOTES - 1; i++) ins.run(p1);
  assert.deepEqual(insertConcepts(db, p1, wira, [d("A"), d("B"), d("C")]), { ok: true, items: 1 }, "berhenti di batas catatan");
  assert.equal(addBoardNote(db, p1, wira, { title: "Satu lagi", body: null, url: null }).ok, false);
});

test("gambar moodboard: hanya gambar, hanya yang selesai diunggah, tetap berkas proyek", async () => {
  const { db, wira, p1, p2, store } = seed();
  const up = (name: string, mime: string, projectId = p1, board = true) => beginUpload(db, store, { projectId, userId: wira, name, mime, size: 10, board });
  assert.equal((await up("denah.pdf", "application/pdf")).ok, false, "bukan gambar ditolak");
  assert.equal((await up("ref.svg", "image/svg+xml")).ok, false, "SVG ditolak");
  const a = await up("fasad.jpg", "image/jpeg");
  const b = await up("interior.webp", "image/webp");
  const other = await up("lain.png", "image/png", p2);
  const plain = await up("foto-survei.jpg", "image/jpeg", p1, false);
  assert.ok(a.ok && b.ok && other.ok && plain.ok);
  assert.equal(boardImages(db, p1).length, 0, "yang belum dikonfirmasi tidak tampil");
  for (const f of [a, b, other, plain]) {
    await store.put(db.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(f.id) as string, Buffer.alloc(10), { mime: "image/jpeg", filename: "x" });
    assert.ok((await finishUpload(db, store, f.id)).ok);
  }
  assert.deepEqual(boardImages(db, p1).map((i) => [i.name, i.uploader]), [["interior.webp", "Wira"], ["fasad.jpg", "Wira"]]);
  assert.deepEqual(boardImages(db, p2).map((i) => i.name), ["lain.png"]);
  assert.deepEqual(listFiles(db, p1).rows.map((f) => [f.name, f.board]), [["foto-survei.jpg", 0], ["interior.webp", 1], ["fasad.jpg", 1]], "gambar moodboard juga tampil di panel Berkas, bertanda");
});

test("gambar konsep: bahan prompt hanya dari scope dan catatan proyek sendiri", () => {
  const { db, wira, p1, p2 } = seed();
  const none = boardBrief(db, p1, []);
  assert.ok(none.ok && none.empty, "tanpa scope dan catatan: ditandai kosong (aksi menolak bila arahan juga kosong)");
  db.prepare("UPDATE projects SET scope='Kafe 2 lantai, rooftop' WHERE id=?").run(p1);
  addBoardNote(db, p1, wira, { title: "Fasad kaca", body: "lengkung, malam hari", url: "https://contoh.id/x" });
  addBoardNote(db, p2, wira, { title: "Rahasia proyek lain", body: null, url: null });
  const mine = boardNotes(db, p1)[0].id, theirs = boardNotes(db, p2)[0].id;
  const r = boardBrief(db, p1, [mine, theirs, mine, -1]);
  assert.ok(r.ok);
  assert.equal(r.notes, 1, "catatan proyek lain dan duplikat diabaikan");
  assert.match(r.text, /Kafe Baru/);
  assert.match(r.text, /Scope: Kafe 2 lantai, rooftop/);
  assert.match(r.text, /- Fasad kaca: lengkung, malam hari/);
  assert.doesNotMatch(r.text, /Rahasia|contoh\.id/, "tautan dan catatan proyek lain tidak ikut");
  const only = boardBrief(db, p1, []);
  assert.ok(only.ok && only.notes === 0 && !only.empty && !/Catatan moodboard/.test(only.text));
  for (let i = 0; i < MAX_BRIEF_NOTES + 3; i++) addBoardNote(db, p1, wira, { title: `C${i}`, body: null, url: null });
  const many = boardBrief(db, p1, boardNotes(db, p1).map((n) => n.id));
  assert.ok(many.ok && many.notes === MAX_BRIEF_NOTES);
});

test("gambar konsep: pembelian, RAB, dan material model 3D ikut dibaca, tanpa harga dan vendor", () => {
  const { db, p1, p2 } = seed();
  const buy = db.prepare("INSERT INTO purchases (project_id, item, spec, vendor, unit_price, status, ai_generated) VALUES (?,?,?,'Toko Rahasia',987654,?,?)");
  buy.run(p1, "Roster beton", "20x20 abu", "dipesan", 0);
  buy.run(p1, "Teraso", null, "rencana", 1);
  buy.run(p1, "Marmer batal", null, "batal", 0);
  buy.run(p2, "Milik proyek lain", null, "dipesan", 0);
  const section = Number(db.prepare("INSERT INTO rab_sections (project_id, name) VALUES (?, 'Lantai')").run(p1).lastInsertRowid);
  db.prepare("INSERT INTO rab_items (section_id, description, unit, qty_milli, unit_price) VALUES (?, 'Pasang tegel kunci', 'm2', 1000, 987654)").run(section);
  const f = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'a.glb', 'k', 'model/gltf-binary', 1, 'ready')").run(p1).lastInsertRowid);
  db.prepare("INSERT INTO model_info (file_id, info) VALUES (?, ?)").run(f, JSON.stringify({ ok: true, materials: ["Jati tua"] }));
  const r = boardBrief(db, p1, []);
  assert.ok(r.ok && !r.empty);
  assert.match(r.text, /- Roster beton: 20x20 abu \(dipesan\)\n- Teraso \(rencana\) \[usulan AI, belum dipastikan tim\]/);
  assert.match(r.text, /- Lantai: Pasang tegel kunci/);
  assert.match(r.text, /model 3D proyek .*: Jati tua/);
  assert.doesNotMatch(r.text, /987|Rahasia|batal|proyek lain/);
});

test("gambar konsep: daftar permintaan moodboard dan tanda AI di gambar", () => {
  const { db, wira, p1 } = seed();
  const job = (status: string, board: number, ago = "0 hours") =>
    Number(db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, status, est_usd, board, created_at) VALUES (?,?,'image','nb3','p',?,0.05,?,datetime('now', ?))").run(p1, wira, status, board, `-${ago}`).lastInsertRowid);
  const run = job("running", 1), old = job("failed", 1, "2 days"), fresh = job("failed", 1), other = job("running", 0);
  job("done", 1);
  assert.deepEqual(boardJobs(db, p1).map((j) => j.id), [fresh, run], "yang selesai, gagal lama, dan job Generate biasa tidak tampil");
  assert.ok(old && other);
  const f = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status, board) VALUES (?, 'AI gambar 9.png', 'k9', 'image/png', 1, ?, 'ready', 1)").run(p1, wira).lastInsertRowid);
  const g = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status, board) VALUES (?, 'foto.png', 'k10', 'image/png', 1, ?, 'ready', 1)").run(p1, wira).lastInsertRowid);
  db.prepare("UPDATE media_jobs SET file_id=? WHERE id=?").run(f, run);
  assert.deepEqual(boardImages(db, p1).map((i) => [i.id, i.ai]), [[g, 0], [f, 1]]);
});
