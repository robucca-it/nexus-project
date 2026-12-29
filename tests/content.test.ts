import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import {
  ensureReviewLink, findActiveLink, isMove, isTokenShape, moveContents, newReviewToken, normalizeHashtags,
  recordClientDecision, revisionCounts, revisionState, saveContentEdit,
} from "../lib/content.ts";
import { CAPTION_EXAMPLES, captionPrompt } from "../lib/captionPrompt.ts";
import { postText } from "../lib/socialSchedule.ts";
import { finishClock, isClock, typeClock } from "../lib/util.ts";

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
  for (const c of ["hook", "script", "caption_alts", "hashtags", "cta", "shot_list", "package_ai", "revision_todo", "publish_time"]) assert.ok(cols.includes(c), c);
  assert.equal((db.prepare("SELECT package_ai FROM content_items").get() as { package_ai: number }).package_ai, 0);
});

test("suntingan tim dari form lama tidak menimpa keputusan klien", () => {
  const { db, p, add, token, now } = setup();
  const id = add(p.id, "2026-12-05", "review_klien");
  const edit = { id, idea: "Ide baru", platform: "TikTok", publishDate: "2026-12-06", publishTime: "10:00", caption: "caption baru" };
  // Tim membuka form saat status review_klien, lalu klien menyetujui.
  recordClientDecision(db, { token, contentId: id, decision: "setuju", author: null, body: null, now });
  // Tim menyimpan caption tanpa mengubah status: isi tersimpan, status klien dipertahankan, bukan konflik.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "review_klien", status: "review_klien" }), { found: true, status: "disetujui", conflict: false });
  const row = db.prepare("SELECT status, caption, publish_time FROM content_items WHERE id=?").get(id);
  assert.deepEqual(row, { status: "disetujui", caption: "caption baru", publish_time: "10:00" });
  // Tim mencoba mengubah status dari form lama: ditolak sebagai konflik.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "review_klien", status: "terbit" }), { found: true, status: "disetujui", conflict: true });
  // Dari form terbaru, perubahan status berlaku.
  assert.deepEqual(saveContentEdit(db, { ...edit, seenStatus: "disetujui", status: "terbit" }), { found: true, status: "terbit", conflict: false });
  assert.deepEqual(saveContentEdit(db, { ...edit, id: 99999, seenStatus: "draf", status: "draf" }), { found: false });
});

test("simpan konten: caption dan hashtag lama digabung tanpa mengubah teks yang tayang; isian lama lain tidak disentuh", () => {
  const { db, p, add } = setup();
  const id = add(p.id, "2026-12-05", "disetujui");
  db.prepare("UPDATE content_items SET caption='Halo\n\nKopi', hashtags='#kopi #malang', hook='Lihat', script='Naskah' WHERE id=?").run(id);
  const read = () => db.prepare("SELECT caption, hashtags, hook, script FROM content_items WHERE id=?").get(id) as { caption: string; hashtags: string | null; hook: string; script: string };
  const text = postText(read());
  assert.equal(text, "Halo\n\nKopi\n\n#kopi #malang");
  // Browser mengirim baris baru sebagai CRLF.
  saveContentEdit(db, { id, seenStatus: "disetujui", status: "disetujui", idea: "x", platform: "Instagram Feed", publishDate: "2026-12-05", publishTime: null, caption: text.replace(/\n/g, "\r\n") });
  const after = read();
  assert.equal(after.hashtags, null);
  assert.equal(postText(after), text);
  assert.deepEqual([after.hook, after.script], ["Lihat", "Naskah"]);
});

test("tautan klien: dipakai ulang selama berlaku, per proyek dan bulan", () => {
  const { db, p, q, token, now } = setup();
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana', 'a@test.id', 'x', 'NRT', 'staff')").run().lastInsertRowid);
  const link = (over: object) => ensureReviewLink(db, { projectId: p.id, month: "2026-12", userId: user, days: 14, now, ...over });
  assert.equal(link({}), token);
  assert.notEqual(link({ month: "2027-01" }), token);
  assert.notEqual(link({ projectId: q.id }), token);
  db.prepare("UPDATE review_links SET revoked=1 WHERE token=?").run(token);
  const next = link({});
  assert.notEqual(next, token);
  assert.equal(link({}), next);
  assert.notEqual(link({ now: new Date(now.getTime() + 15 * 86_400_000) }), next, "kedaluwarsa: dibuat baru");
  assert.equal(findActiveLink(db, next, now)?.month, "2026-12");
});

test("pindah status beberapa konten: hanya proyek, bulan, dan tahap yang sesuai", () => {
  const { db, p, q, add } = setup();
  const draft = add(p.id, "2026-12-05", "draf"), rev = add(p.id, "2026-12-06", "revisi"), ok = add(p.id, "2026-12-07", "disetujui"), live = add(p.id, "2026-12-08", "terbit");
  const otherMonth = add(p.id, "2027-01-02", "draf"), otherProject = add(q.id, "2026-12-05", "draf"), unpicked = add(p.id, "2026-12-09", "draf");
  const ids = [draft, rev, ok, live, otherMonth, otherProject];
  const status = (id: number) => db.prepare("SELECT status FROM content_items WHERE id=?").pluck().get(id);
  assert.equal(moveContents(db, { projectId: p.id, month: "2026-12", ids, to: "review_klien" }), 2);
  assert.deepEqual([draft, rev, ok, live, otherMonth, otherProject, unpicked].map(status), ["review_klien", "review_klien", "disetujui", "terbit", "draf", "draf", "draf"]);
  assert.equal(moveContents(db, { projectId: p.id, month: "2026-12", ids, to: "disetujui" }), 2);
  assert.equal(status(live), "terbit");
  assert.ok(isMove("disetujui") && !isMove("terbit") && !isMove("toString"));
});

test("isian jam: diketik bebas, disimpan sebagai HH:MM 24 jam", () => {
  const type = (keys: string) => [...keys].reduce((v, k) => typeClock(v + k), "");
  for (const [keys, want] of [["1830", "18:30"], ["18.30", "18:30"], ["18:30", "18:30"], ["930", "09:30"], ["9:05", "09:05"], ["2:30", "02:30"], ["9", "09:00"], ["18", "18:00"], ["1", "01:00"], ["18:3", "18:30"], ["0005", "00:05"], ["", ""], ["abc", ""]]) {
    assert.equal(finishClock(type(keys)), want, `diketik ${keys}`);
    assert.equal(finishClock(keys), want, `ditempel ${keys}`);
  }
  // Menghapus dari belakang tidak tersangkut di titik dua.
  assert.deepEqual([typeClock("18:3"), typeClock("18:"), typeClock("1"), typeClock("0")], ["18:3", "18", "1", "0"]);
  for (const bad of ["2400", "1260", "25"]) assert.equal(isClock(finishClock(bad)), false, bad);
});

test("caption Sora: contoh menentukan gaya; tanpa contoh kembali ke gaya platform", () => {
  const p = { clientName: "Kedai Seduh", platform: "Instagram Feed", idea: "Croissant baru", caption: null, guide: null, best: null };
  const text = (x: Partial<Parameters<typeof captionPrompt>[0]> & { examples: string }) => { const r = captionPrompt({ ...p, ...x }); return `${r.rules}\n${r.data}`; };
  const like = text({ examples: CAPTION_EXAMPLES });
  assert.match(like, /Your daily coffee fix/);
  assert.match(like, /Tanpa hashtag\./);
  assert.match(like, /bahasa yang sama dengan contoh/);
  assert.doesNotMatch(like, /ajakan yang jelas|selengkapnya/);
  assert.match(text({ examples: "Ngopi dulu #kopi" }), /ikuti pola di contoh, paling banyak 5/);
  // Caption yang sudah ditulis tim tidak diganti bahasanya.
  assert.match(text({ caption: "Baru hari ini", examples: CAPTION_EXAMPLES }), /Pertahankan maksud, fakta, dan bahasa caption/);
  const plain = text({ examples: "" });
  assert.match(plain, /ajakan yang jelas/);
  assert.match(plain, /selengkapnya/);
  assert.doesNotMatch(plain, /Contoh caption/);
});
