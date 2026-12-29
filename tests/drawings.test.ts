import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { addDrawing, addTeamNote, clientDrawingDecision, createShare, deleteDrawing, findShared, listDrawings, requestReview, revokeShare } from "../lib/drawings.ts";
import { beginUpload, finishUpload, listFiles, removeFile } from "../lib/files.ts";
import type { ObjectStore } from "../lib/storage.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string) => Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', 'WPB', 'staff')").run(name, `${name}@test.id`).lastInsertRowid);
  const wira = user("Wira"), dian = user("Dian");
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
  const upload = async (projectId: number, drawingId: number, name: string, mime = "application/pdf") => {
    const r = await beginUpload(db, store, { projectId, userId: wira, name, mime, size: 10, drawingId });
    if (!r.ok) return r;
    await store.put(db.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(r.id) as string, Buffer.alloc(10), { mime, filename: name });
    return finishUpload(db, store, r.id);
  };
  return { db, wira, dian, p1, p2, store, upload };
}
const one = (db: DB, projectId: number) => listDrawings(db, projectId)[0];
/** Id berkas versi yang sedang direview (yang dikirim form keputusan sebagai `v`). */
const rv = (db: DB, projectId: number) => one(db, projectId).review_file_id;

test("gambar kerja: versi bernomor, hanya PDF atau gambar, terikat pada proyeknya", async () => {
  const { db, wira, p1, p2, store, upload } = seed();
  assert.equal(addDrawing(db, p1, wira, "  ").ok, false);
  const d = addDrawing(db, p1, wira, " Denah   lantai 1 ");
  assert.ok(d.ok);
  assert.equal(one(db, p1).title, "Denah lantai 1");
  assert.equal((await upload(p1, d.id, "denah.dwg", "application/acad")).ok, false, "DWG tidak bisa dibuka di browser");
  assert.equal((await upload(p2, d.id, "denah.pdf")).ok, false, "tidak bisa menempel ke gambar proyek lain");
  assert.ok((await upload(p1, d.id, "denah-v1.pdf")).ok);
  assert.ok((await upload(p1, d.id, "denah-v2.png", "image/png")).ok);
  const pending = await beginUpload(db, store, { projectId: p1, userId: wira, name: "belum.pdf", mime: "application/pdf", size: 10, drawingId: d.id });
  assert.ok(pending.ok);
  assert.deepEqual(one(db, p1).versions.map((v) => [v.no, v.name, v.uploader]), [[2, "denah-v2.png", "Wira"], [1, "denah-v1.pdf", "Wira"]], "terbaru dulu, yang belum selesai diunggah tidak dihitung");
  assert.deepEqual(listFiles(db, p1).rows.map((f) => f.drawing_id), [d.id, d.id], "versi juga tampil sebagai berkas proyek");
  assert.equal(listDrawings(db, p2).length, 0);
  assert.equal(deleteDrawing(db, p2, d.id), false);
  assert.equal(deleteDrawing(db, p1, d.id), true);
  assert.deepEqual(listFiles(db, p1).rows.map((f) => f.drawing_id), [null, null], "gambar dihapus: berkasnya tetap, tanpa tautan");
});

test("alur review tim: minta review, komentar, keputusan sekali saja", async () => {
  const { db, wira, dian, p1, p2, upload } = seed();
  const d = addDrawing(db, p1, wira, "Tampak depan");
  assert.ok(d.ok);
  assert.equal(requestReview(db, p1, d.id).ok, false, "belum ada versi");
  assert.ok((await upload(p1, d.id, "tampak-v1.pdf")).ok);
  assert.equal(addTeamNote(db, p1, d.id, { userId: dian, kind: "setuju", body: null, seen: one(db, p1).versions[0].id }).ok, false, "belum diminta review");
  assert.ok(addTeamNote(db, p1, d.id, { userId: wira, kind: "komentar", body: "Skala belum dicantumkan." }).ok, "komentar boleh kapan saja");
  assert.equal(addTeamNote(db, p1, d.id, { userId: wira, kind: "komentar", body: " " }).ok, false);
  assert.equal(requestReview(db, p2, d.id).ok, false, "lewat proyek lain ditolak");
  assert.ok(requestReview(db, p1, d.id).ok);
  assert.equal(requestReview(db, p1, d.id).ok, false, "sudah menunggu review");
  const v1 = rv(db, p1);
  assert.equal(addTeamNote(db, p1, d.id, { userId: dian, kind: "revisi", body: "", seen: v1 }).ok, false, "revisi wajib bercatatan");
  assert.equal(addTeamNote(db, p2, d.id, { userId: dian, kind: "setuju", body: null, seen: v1 }).ok, false);
  assert.equal(addTeamNote(db, p1, d.id, { userId: dian, kind: "setuju", body: null }).ok, false, "tanpa versi yang dilihat tidak bisa memutuskan");
  assert.ok(addTeamNote(db, p1, d.id, { userId: dian, kind: "revisi", body: "Pintu utama\r\n\r\n\r\n\r\nterlalu sempit.", seen: v1 }).ok);
  assert.equal(addTeamNote(db, p1, d.id, { userId: wira, kind: "setuju", body: null, seen: v1 }).ok, false, "keputusan kedua ditolak");
  assert.equal(one(db, p1).status, "revisi");
  assert.ok((await upload(p1, d.id, "tampak-v2.pdf")).ok);
  assert.deepEqual([one(db, p1).status, one(db, p1).review_no], ["revisi", 1], "unggah versi baru tidak mengubah status versi lama");
  assert.ok(requestReview(db, p1, d.id).ok);
  assert.ok(addTeamNote(db, p1, d.id, { userId: dian, kind: "setuju", body: null, seen: rv(db, p1) }).ok);
  const after = one(db, p1);
  assert.deepEqual([after.status, after.review_no], ["disetujui", 2]);
  assert.equal(requestReview(db, p1, d.id).ok, false, "versi yang sudah disetujui tidak dikirim ulang");
  assert.deepEqual(after.notes.map((n) => [n.kind, n.who, n.version_no, n.from_client, n.body]), [
    ["komentar", "Wira", 1, 0, "Skala belum dicantumkan."],
    ["revisi", "Dian", 1, 0, "Pintu utama\n\nterlalu sempit."],
    ["setuju", "Dian", 2, 0, null],
  ]);
  assert.match(after.notes[0].at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
});

test("link klien: berlaku 14 hari, bisa dicabut dan diganti, hanya versi yang direview, komentar tim tidak ikut", async () => {
  const { db, wira, p1, p2, upload } = seed();
  const d = addDrawing(db, p1, wira, "Denah lantai 2");
  assert.ok(d.ok);
  const t0 = new Date("2026-12-14T03:00:00Z");
  assert.equal(createShare(db, p1, d.id, t0).ok, false, "belum ada versi untuk diperlihatkan");
  assert.ok((await upload(p1, d.id, "lt2-v1.pdf")).ok);
  assert.ok((await upload(p1, d.id, "lt2-v2.pdf")).ok);
  assert.equal(createShare(db, p1, d.id, t0).ok, false, "belum ada versi yang dikirim untuk direview");
  assert.ok(requestReview(db, p1, d.id).ok);
  assert.equal(createShare(db, p2, d.id, t0).ok, false);
  const s = createShare(db, p1, d.id, t0);
  assert.ok(s.ok);
  addTeamNote(db, p1, d.id, { userId: wira, kind: "komentar", body: "Catatan internal: klien ini cerewet." });
  const seen = findShared(db, s.token, t0);
  assert.ok(seen);
  assert.deepEqual([seen.title, seen.client, seen.status, seen.version?.no, seen.version?.name], ["Denah lantai 2", "Kopi Senja", "review", 2, "lt2-v2.pdf"]);
  const v = seen.version!.id;
  assert.deepEqual(seen.decisions, []);
  assert.equal(JSON.stringify(seen).includes("cerewet"), false, "komentar internal tidak pernah sampai ke klien");
  for (const bad of ["", "x", s.token.slice(0, 21), `${s.token}x`, null, 42]) assert.equal(findShared(db, bad, t0), null);
  assert.ok(findShared(db, s.token, new Date("2026-12-28T02:59:59Z")), "masih berlaku sesaat sebelum 14 hari");
  assert.equal(findShared(db, s.token, new Date("2026-12-28T03:00:00Z")), null, "kedaluwarsa tepat 14 hari");

  assert.equal(clientDrawingDecision(db, { token: s.token, decision: "revisi", author: "Bu Sari", body: " ", seen: v, now: t0 }).ok, false);
  assert.equal(clientDrawingDecision(db, { token: s.token, decision: "setuju", author: "Bu Sari", body: null, now: t0 }).ok, false, "tanpa versi yang dilihat tidak bisa memutuskan");
  assert.ok(clientDrawingDecision(db, { token: s.token, decision: "revisi", author: "  Bu   Sari ", body: "Tangga dipindah ke sisi timur.", seen: v, now: t0 }).ok);
  assert.equal(clientDrawingDecision(db, { token: s.token, decision: "setuju", author: "Bu Sari", body: null, seen: v, now: t0 }).ok, false, "klik ganda tidak tercatat dua kali");
  const drawing = one(db, p1);
  assert.equal(drawing.status, "revisi");
  assert.deepEqual(drawing.notes.at(-1), { id: drawing.notes.at(-1)!.id, kind: "revisi", body: "Tangga dipindah ke sisi timur.", who: "Bu Sari", from_client: 1, version_no: 2, at: drawing.notes.at(-1)!.at });
  assert.deepEqual(findShared(db, s.token, t0)?.decisions.map((x) => [x.kind, x.who, x.body]), [["revisi", "Bu Sari", "Tangga dipindah ke sisi timur."]]);

  // Link baru mematikan link lama; cabut mematikan semuanya.
  const s2 = createShare(db, p1, d.id, t0);
  assert.ok(s2.ok && s2.token !== s.token);
  assert.equal(findShared(db, s.token, t0), null);
  assert.ok(findShared(db, s2.token, t0));
  assert.equal(revokeShare(db, p2, d.id), false);
  assert.equal(revokeShare(db, p1, d.id), true);
  assert.equal(findShared(db, s2.token, t0), null);
  assert.equal(clientDrawingDecision(db, { token: s2.token, decision: "setuju", author: null, body: null, seen: v, now: t0 }).ok, false);
});

test("status selalu tentang versi yang dikirim untuk direview, bukan versi terbaru", async () => {
  const { db, wira, dian, p1, store, upload } = seed();
  const d = addDrawing(db, p1, wira, "Potongan A-A");
  assert.ok(d.ok);
  const t0 = new Date("2026-12-14T03:00:00Z");
  assert.ok((await upload(p1, d.id, "pot-v1.pdf")).ok);
  assert.ok(requestReview(db, p1, d.id).ok);
  const s = createShare(db, p1, d.id, t0);
  assert.ok(s.ok);
  const v1 = rv(db, p1)!;

  // Draf baru diunggah saat v1 masih direview: klien tetap hanya melihat v1.
  assert.ok((await upload(p1, d.id, "pot-v2-draf.pdf")).ok);
  const mid = one(db, p1);
  const v2 = mid.versions[0].id;
  assert.deepEqual([mid.status, mid.review_no, mid.versions.length], ["review", 1, 2]);
  assert.deepEqual([findShared(db, s.token, t0)?.version?.no, findShared(db, s.token, t0)?.version?.name], [1, "pot-v1.pdf"]);
  assert.equal(JSON.stringify(findShared(db, s.token, t0)).includes("draf"), false, "draf yang belum dikirim tidak sampai ke klien");
  assert.equal(addTeamNote(db, p1, d.id, { userId: dian, kind: "setuju", body: null, seen: v2 }).ok, false, "tidak bisa menyetujui versi yang tidak direview");

  // Tim mengirim v2. Klien yang halamannya masih menampilkan v1 tidak bisa menyetujui v2 tanpa melihatnya.
  assert.ok(requestReview(db, p1, d.id).ok);
  assert.equal(clientDrawingDecision(db, { token: s.token, decision: "setuju", author: "Pak Budi", body: null, seen: v1, now: t0 }).ok, false);
  assert.equal(one(db, p1).status, "review");
  assert.equal(findShared(db, s.token, t0)?.version?.id, v2);
  assert.ok(clientDrawingDecision(db, { token: s.token, decision: "setuju", author: "Pak Budi", body: null, seen: v2, now: t0 }).ok);
  assert.deepEqual([one(db, p1).status, one(db, p1).review_no, one(db, p1).notes.at(-1)?.version_no], ["disetujui", 2, 2]);

  // Versi lama dihapus: persetujuan v2 tetap. Versi yang disetujui dihapus: kembali ke draf, catatan tetap.
  assert.equal(await removeFile(db, store, v1), true);
  assert.deepEqual([one(db, p1).status, one(db, p1).review_file_id], ["disetujui", v2]);
  assert.equal(await removeFile(db, store, v2), true);
  const end = one(db, p1);
  assert.deepEqual([end.status, end.review_file_id, end.review_no, end.versions.length, end.notes.length], ["draf", null, null, 0, 1]);
  assert.equal(end.notes[0].version_no, null);
  const shared = findShared(db, s.token, t0);
  assert.ok(shared && shared.version === null, "link masih hidup tetapi tidak ada versi untuk ditampilkan");
  assert.equal(clientDrawingDecision(db, { token: s.token, decision: "setuju", author: "Pak Budi", body: null, seen: v2, now: t0 }).ok, false);
});
