import { test } from "node:test";
import { pick } from "../lib/i18n.ts";
import assert from "./assertId.ts";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { nameMatches, deleteProject, deleteSummary, mayDeleteProject } from "../lib/projectDelete.ts";
import { mediaUsage } from "../lib/media.ts";
import { StoreError, type ObjectStore } from "../lib/storage.ts";
import { todayWIB } from "../lib/util.ts";

function fakeStore() {
  const objects = new Set<string>();
  const s = { downAfter: Infinity, removed: 0 };
  const store = {
    async remove(key: string) {
      if (s.removed >= s.downAfter) throw new StoreError("down");
      s.removed++;
      objects.delete(key);
    },
  } as unknown as ObjectStore;
  return { store, objects, s };
}

const count = (db: DB, sql: string, ...a: unknown[]) => db.prepare(sql).pluck().get(...a) as number;

/** Proyek WPB berisi data di hampir semua tabel turunan, plus proyek lain yang tidak boleh tersentuh. */
function seed() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A','a@x.id','x','WPB','admin')").run().lastInsertRowid);
  const { id, code } = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 });
  const other = createProject(db, { agency: "WPB", clientId: c, title: "Rumah", kind: "proyek", year: 2026 }).id;
  const f = fakeStore();
  const file = (pid: number, k: string) => {
    f.objects.add(k);
    return Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?,?,?,?,?,'ready')").run(pid, `${k}.png`, k, "image/png", 10).lastInsertRowid);
  };
  const f1 = file(id, "projects/1/a");
  file(id, "projects/1/b");
  file(other, "projects/2/c");
  db.prepare("INSERT INTO tasks (project_id, title) VALUES (?, 'Survei')").run(id);
  db.prepare("INSERT INTO leads (client_name, project_id) VALUES ('Klien', ?)").run(id);
  const ci = Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea) VALUES (?, '2026-12-20', 'TikTok', 'x')").run(id).lastInsertRowid);
  db.prepare("INSERT INTO content_feedback (content_id, kind) VALUES (?, 'setuju')").run(ci);
  db.prepare("INSERT INTO review_links (project_id, month, token, expires_at) VALUES (?, '2026-12', 'tok1', datetime('now','+1 day'))").run(id);
  const dr = Number(db.prepare("INSERT INTO drawings (project_id, title, review_file_id, share_token, share_expires_at) VALUES (?, 'Denah', ?, 'tok2', datetime('now','+1 day'))").run(id, f1).lastInsertRowid);
  db.prepare("INSERT INTO drawing_notes (drawing_id, kind, body) VALUES (?, 'komentar', 'ok')").run(dr);
  db.prepare("INSERT INTO tour_shares (project_id, token, expires_at) VALUES (?, 'tok3', datetime('now','+1 day'))").run(id);
  db.prepare("INSERT INTO model_shares (file_id, token, expires_at) VALUES (?, 'tok4', datetime('now','+1 day'))").run(f1);
  const sec = Number(db.prepare("INSERT INTO rab_sections (project_id, name) VALUES (?, 'Struktur')").run(id).lastInsertRowid);
  db.prepare("INSERT INTO rab_items (section_id, description) VALUES (?, 'Beton')").run(sec);
  db.prepare("INSERT INTO purchases (project_id, item) VALUES (?, 'Semen')").run(id);
  db.prepare("INSERT INTO moodboard_notes (project_id, title) VALUES (?, 'Ref')").run(id);
  const deck = Number(db.prepare("INSERT INTO decks (project_id, title) VALUES (?, 'Pitch')").run(id).lastInsertRowid);
  db.prepare("INSERT INTO deck_slides (deck_id, position, file_id) VALUES (?, 1, ?)").run(deck, f1);
  const chat = Number(db.prepare("INSERT INTO assistant_chats (project_id, title) VALUES (?, 'Ide')").run(id).lastInsertRowid);
  db.prepare("INSERT INTO assistant_messages (chat_id, role, body) VALUES (?, 'user', 'halo')").run(chat);
  const job = (pid: number, status: string, usd: number, kind = "image") =>
    db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, status, est_usd, file_id) VALUES (?,?,?,?,?,?,?,?)").run(pid, u, kind, "m", "p", status, usd, pid === id ? f1 : null);
  job(id, "done", 0.5);
  job(id, "done", 1.25, "video");
  job(id, "failed", 9);
  job(other, "done", 0.1);
  return { db, id, code, other, f, job };
}

test("hanya admin yang boleh; nama proyek harus diketik (tanpa peka huruf besar, spasi, tanda baca)", () => {
  assert.equal(mayDeleteProject({ role: "admin" }), true);
  assert.equal(mayDeleteProject({ role: "staff" }), false);
  assert.equal(nameMatches(" rumah pak budi tahap 2 ", "Rumah Pak Budi – Tahap 2"), true);
  for (const bad of ["Rumah Pak Budi", "Rumah Pak Budi Tahap 3", "", " ", "–", null, undefined, 1]) assert.equal(nameMatches(bad, "Rumah Pak Budi – Tahap 2"), false);
  assert.equal(nameMatches("!!!", "???"), false, "judul tanpa huruf dibandingkan apa adanya");
});

test("ringkasan menyebut data yang ikut terhapus", () => {
  const { db, id } = seed();
  const s = Object.fromEntries(deleteSummary(db, id).map((r) => [pick(r.label, "id"), r.n]));
  assert.equal(s["berkas"], 2);
  assert.equal(s["tautan klien"], 4);
  assert.equal(s["riwayat pembuatan media"], 3);
  assert.equal(s["laporan"], undefined, "jenis kosong tidak ditampilkan");
});

test("nama salah: tidak ada yang berubah", async () => {
  const { db, id, code, f } = seed();
  const r = await deleteProject(db, f.store, id, code);
  assert.equal(r.ok, false);
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", id), 1);
  assert.equal(count(db, "SELECT revoked FROM review_links WHERE token='tok1'"), 0);
  assert.equal(f.objects.size, 3);
});

test("hapus: proyek, turunan, dan objek bucket hilang; proyek lain, klien, lead, dan biaya media tetap", async () => {
  const { db, id, code, other, f } = seed();
  const month = todayWIB().slice(0, 7);
  const before = mediaUsage(db, month);
  const r = await deleteProject(db, f.store, id, "Kafe");
  assert.deepEqual(r, { ok: true, code, title: "Kafe" });
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", id), 0);
  for (const t of ["tasks", "files", "content_items", "review_links", "drawings", "tour_shares", "rab_sections", "purchases", "moodboard_notes", "decks", "assistant_chats", "media_jobs"])
    assert.equal(count(db, `SELECT COUNT(*) FROM ${t} WHERE project_id=?`, id), 0, t);
  for (const t of ["content_feedback", "drawing_notes", "rab_items", "deck_slides", "assistant_messages"]) assert.equal(count(db, `SELECT COUNT(*) FROM ${t}`), 0, t);
  assert.deepEqual([...f.objects], ["projects/2/c"], "objek proyek lain tidak tersentuh");
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", other), 1);
  assert.equal(count(db, "SELECT COUNT(*) FROM clients"), 1);
  assert.equal(count(db, "SELECT COUNT(*) FROM leads WHERE project_id IS NULL"), 1, "lead tetap, tautannya dilepas");
  const after = mediaUsage(db, month);
  assert.equal(after.spentUsd, before.spentUsd, "pagu media bulan ini tidak kembali");
  assert.equal(after.images, before.images);
  assert.equal(after.videos, before.videos);
  assert.equal(db.prepare("PRAGMA foreign_key_check").all().length, 0);
});

test("biaya dari dua proyek yang dihapus di bulan yang sama dijumlahkan", async () => {
  const { db, id, other, f } = seed();
  const month = todayWIB().slice(0, 7);
  const total = mediaUsage(db, month).spentUsd;
  await deleteProject(db, f.store, id, "Kafe");
  const otherCode = db.prepare("SELECT code FROM projects WHERE id=?").pluck().get(other) as string;
  assert.deepEqual(await deleteProject(db, f.store, other, "Rumah"), { ok: true, code: otherCode, title: "Rumah" });
  assert.ok(Math.abs(mediaUsage(db, month).spentUsd - total) < 1e-9);
  assert.equal(count(db, "SELECT jobs FROM media_spend_carry WHERE month=? AND kind='image'", month), 2);
});

test("generate yang masih berjalan menahan penghapusan", async () => {
  const { db, id, f, job } = seed();
  job(id, "running", 0.2);
  const r = await deleteProject(db, f.store, id, "Kafe");
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /pembuatan media/);
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", id), 1);
  assert.equal(f.objects.size, 3, "belum ada berkas yang dihapus");
});

test("storage tidak aktif: proyek berberkas ditolak, proyek tanpa berkas tetap bisa dihapus", async () => {
  const { db, id } = seed();
  assert.equal((await deleteProject(db, null, id, "Kafe")).ok, false);
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", id), 1);
  db.prepare("DELETE FROM files WHERE project_id=?").run(id);
  assert.equal((await deleteProject(db, null, id, "Kafe")).ok, true);
});

test("storage putus di tengah: link klien sudah dicabut, sisa berkas tetap tercatat, ulangi berhasil", async () => {
  const { db, id, code, f } = seed();
  f.s.downAfter = 1;
  await assert.rejects(deleteProject(db, f.store, id, "Kafe"), StoreError);
  assert.equal(count(db, "SELECT COUNT(*) FROM projects WHERE id=?", id), 1);
  assert.equal(count(db, "SELECT COUNT(*) FROM review_links WHERE project_id=? AND revoked=0", id), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM drawings WHERE share_token IS NOT NULL"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM tour_shares"), 0);
  assert.equal(count(db, "SELECT COUNT(*) FROM files WHERE project_id=?", id), 1, "berkas yang objeknya belum terhapus tetap tercatat");
  f.s.downAfter = Infinity;
  assert.deepEqual(await deleteProject(db, f.store, id, "Kafe"), { ok: true, code, title: "Kafe" });
  assert.deepEqual([...f.objects], ["projects/2/c"]);
});
