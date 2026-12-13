import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import {
  cleanPillars, findActiveLink, isTokenShape, newReviewToken, normalizeHashtags, parseCaptionAlts, parsePillars,
  recordClientDecision, revisionCounts, revisionState, saveContentEdit,
} from "../lib/content.ts";

function setup() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kedai Seduh')").run().lastInsertRowid);
  const p = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const q = createProject(db, { agency: "NRT", clientId: c, title: "SMM lain", kind: "retainer", year: 2026 });
  const add = (pid: number, date: string, status: string) =>
    Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, ?, 'Instagram Feed', 'x', ?)").run(pid, date, status).lastInsertRowid);
  const token = newReviewToken();
  db.prepare("INSERT INTO review_links (project_id, month, token, expires_at) VALUES (?, '2026-12', ?, ?)").run(p.id, token, "2027-01-01T00:00:00.000Z");
  return { db, p, q, add, token, now: new Date("2026-12-11T00:00:00Z") };
}

test("pilar: normalisasi, batas, JSON rusak", () => {
  assert.deepEqual(cleanPillars([{ name: "  Produk ", goal: "jual", share: 40.4 }, { name: "", goal: "x", share: 10 }, { name: "Edu", goal: null, share: 250 }]), [
    { name: "Produk", goal: "jual", share: 40 },
    { name: "Edu", goal: "", share: 100 },
  ]);
  assert.deepEqual(parsePillars("{rusak"), []);
  assert.deepEqual(parsePillars('{"a":1}'), []);
  assert.equal(cleanPillars(Array.from({ length: 20 }, (_, i) => ({ name: `P${i}`, goal: "", share: 5 }))).length, 8);
  assert.deepEqual(parseCaptionAlts('["a"," ",3,"b"]'), ["a", "b"]);
});

test("hashtag: #, tanpa spasi, unik tanpa beda huruf, maks 30", () => {
  assert.deepEqual(normalizeHashtags(["kopi", "#Kopi", "##kopi malang", "", "#KopiMalang"]), ["#kopi", "#kopimalang"]);
  assert.equal(normalizeHashtags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length, 30);
});

test("status revisi: batas belum ditentukan tidak pernah 'melewati'", () => {
  assert.equal(revisionState(5, null).over, false);
  assert.equal(revisionState(2, 2).over, false);
  assert.equal(revisionState(3, 2).over, true);
});

test("token pratinjau: bentuk, kedaluwarsa, dicabut", () => {
  const { db, token, now } = setup();
  assert.ok(isTokenShape(token));
  assert.ok(!isTokenShape("../../etc"));
  assert.ok(findActiveLink(db, token, now));
  assert.equal(findActiveLink(db, token, new Date("2027-01-02T00:00:00Z")), null, "kedaluwarsa");
  assert.equal(findActiveLink(db, newReviewToken(), now), null, "token tak dikenal");
  db.prepare("UPDATE review_links SET revoked=1").run();
  assert.equal(findActiveLink(db, token, now), null, "dicabut");
});

test("keputusan klien: hanya konten proyek+bulan link, status review_klien, revisi dihitung", () => {
  const { db, p, q, add, token, now } = setup();
  const a = add(p.id, "2026-12-05", "review_klien");
  const b = add(p.id, "2026-12-06", "review_klien");
  const draft = add(p.id, "2026-12-07", "draf");
  const otherMonth = add(p.id, "2027-01-03", "review_klien");
  const otherProject = add(q.id, "2026-12-05", "review_klien");

  assert.deepEqual(recordClientDecision(db, { token, contentId: a, decision: "setuju", author: "Laras", body: null, now }), { ok: true, status: "disetujui" });
  assert.equal(recordClientDecision(db, { token, contentId: a, decision: "revisi", author: null, body: "ganti", now }).ok, false, "sudah diputuskan");
  assert.equal(recordClientDecision(db, { token, contentId: b, decision: "revisi", author: null, body: " ", now }).ok, false, "revisi wajib ada catatan");
  assert.deepEqual(recordClientDecision(db, { token, contentId: b, decision: "revisi", author: null, body: "Foto kurang terang", now }), { ok: true, status: "revisi" });
  for (const id of [draft, otherMonth, otherProject])
    assert.equal(recordClientDecision(db, { token, contentId: id, decision: "setuju", author: null, body: null, now }).ok, false);
  assert.equal(recordClientDecision(db, { token: "x", contentId: b, decision: "setuju", author: null, body: null, now }).ok, false, "token salah");

  // Tim mengirim ulang, klien minta revisi lagi -> revisi ke-2.
  db.prepare("UPDATE content_items SET status='review_klien' WHERE id=?").run(b);
  recordClientDecision(db, { token, contentId: b, decision: "revisi", author: null, body: "Caption kepanjangan", now });
  const counts = revisionCounts(db, [a, b, draft]);
  assert.equal(counts.get(b), 2);
  assert.equal(counts.get(a), undefined);
  const statuses = db.prepare("SELECT id, status FROM content_items ORDER BY id").all() as { id: number; status: string }[];
  assert.deepEqual(statuses.map((s) => s.status), ["disetujui", "revisi", "draf", "review_klien", "review_klien"]);
});

test("migrasi: kolom baru ditambahkan ke DB lama, aman dijalankan ulang", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const Database = (await import("better-sqlite3")).default;
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "narta-")), "old.db");
  const old = new Database(file);
  old.exec(`CREATE TABLE content_items (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL, publish_date TEXT NOT NULL, platform TEXT NOT NULL,
    pillar TEXT, idea TEXT NOT NULL, caption TEXT, status TEXT NOT NULL DEFAULT 'ide', ai_generated INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO content_items (project_id, publish_date, platform, idea) VALUES (1, '2026-12-01', 'Instagram Feed', 'lama');`);
  old.close();
  openDb(file).close();
  const db = openDb(file);
  const cols = (db.prepare("PRAGMA table_info(content_items)").all() as { name: string }[]).map((c) => c.name);
  for (const c of ["hook", "script", "caption_alts", "hashtags", "cta", "shot_list", "package_ai", "revision_todo"]) assert.ok(cols.includes(c), c);
  assert.equal((db.prepare("SELECT package_ai FROM content_items").get() as { package_ai: number }).package_ai, 0);
});

test("suntingan tim dari form lama tidak menimpa keputusan klien", () => {
  const { db, p, add, token, now } = setup();
  const id = add(p.id, "2026-12-05", "review_klien");
  const edit = { id, caption: "caption baru", publishDate: null, hook: null, script: null, hashtags: null, cta: null, shotList: null, revisionTodo: null };
  // Tim membuka form saat status review_klien, lalu klien menyetujui.
  recordClientDecision(db, { token, contentId: id, decision: "setuju", author: null, body: null, now });
  // Tim menyimpan caption tanpa mengubah status: isi tersimpan, status klien dipertahankan, bukan konflik.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "review_klien", status: "review_klien" }), { found: true, status: "disetujui", conflict: false });
  const row = db.prepare("SELECT status, caption FROM content_items WHERE id=?").get(id) as { status: string; caption: string };
  assert.deepEqual(row, { status: "disetujui", caption: "caption baru" });
  // Tim mencoba mengubah status dari form lama: ditolak sebagai konflik.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "review_klien", status: "terbit" }), { found: true, status: "disetujui", conflict: true });
  // Dari form terbaru, perubahan status berlaku.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "disetujui", status: "terbit" }), { found: true, status: "terbit", conflict: false });
  assert.deepEqual(saveContentEdit(db, { ...edit, id: 99999, seenStatus: "draf", status: "draf" }), { found: false });
});
