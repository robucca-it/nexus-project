import { test } from "node:test";
import assert from "./assertId.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { openDb, createProject } from "../lib/db.ts";
import {
  MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, MAX_TRANSCRIPT_CHARS, canUseScope, chatContext, chatMessages, chatTranscript, deleteChat, getChat, listChats,
  projectContext, saveReply, scopeFromParams, startTurn, undoTurn, type Scope,
} from "../lib/assistant.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string, role = "staff") =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@test.id`, agency, role).lastInsertRowid);
  const ana = user("Ana", "NRT");
  const c = Number(db.prepare("INSERT INTO clients (name, city, phone, contact_name) VALUES ('Kopi Senja','Malang','0812-000-111','Bu Sari')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi Senja", kind: "retainer", year: 2026 });
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 });
  const A = { id: ana, agency: "NRT" as const, name: "Ana", role: "staff" as const };
  const proj = (id: number): Scope => ({ kind: "proyek", projectId: id });
  return { db, ana, A, p1, p2, user, proj };
}

test("giliran percakapan: buat percakapan, simpan jawaban, riwayat berurutan", () => {
  const { db, ana, A, p1, proj } = seed();
  const t1 = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "  Minta ide\nkonsep   konten Desember  " });
  assert.ok(t1.ok);
  assert.equal(t1.createdChat, true);
  assert.deepEqual(t1.turns, [{ role: "user", content: "Minta ide\nkonsep   konten Desember" }]);
  saveReply(db, t1.chatId, "Tiga arah: ...");
  const t2 = startTurn(db, { user: A, scope: proj(p1.id), chatId: t1.chatId, text: "Kembangkan arah kedua" });
  assert.ok(t2.ok);
  assert.equal(t2.createdChat, false);
  assert.deepEqual(t2.turns.map((t) => t.role), ["user", "assistant", "user"]);

  const chats = listChats(db, A, proj(p1.id));
  assert.deepEqual(chats.map((c) => [c.title, c.creator, c.messages]), [["Minta ide konsep konten Desember", "Ana", 3]]);
  const msgs = chatMessages(db, A, t1.chatId);
  assert.deepEqual(msgs.map((m) => [m.role, m.author, m.body]), [["user", "Ana", "Minta ide\nkonsep   konten Desember"], ["assistant", null, "Tiga arah: ..."], ["user", "Ana", "Kembangkan arah kedua"]]);
  assert.match(msgs[0].at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  // Pertanyaan t2 tidak pernah dijawab (mis. server berhenti di tengah jawaban): giliran berikutnya
  // menggabungnya, supaya riwayat yang dikirim ke AI tetap berselang-seling.
  const t3 = startTurn(db, { user: A, scope: proj(p1.id), chatId: t1.chatId, text: "Halo?" });
  assert.ok(t3.ok);
  assert.deepEqual(t3.turns.map((t) => t.role), ["user", "assistant", "user"]);
  assert.equal(t3.turns[2].content, "Kembangkan arah kedua\n\nHalo?");
});

test("validasi pesan dan batas panjang percakapan", () => {
  const { db, ana, A, p1, proj } = seed();
  assert.equal(startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "   " }).ok, false);
  assert.equal(startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "x".repeat(MAX_MESSAGE_CHARS + 1) }).ok, false);
  assert.equal(listChats(db, A, proj(p1.id)).length, 0, "pesan yang ditolak tidak membuat percakapan");
  const first = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "x".repeat(MAX_MESSAGE_CHARS) });
  assert.ok(first.ok);
  saveReply(db, first.chatId, "ok");
  for (let i = 2; i < MAX_CHAT_MESSAGES; i += 2) {
    const t = startTurn(db, { user: A, scope: proj(p1.id), chatId: first.chatId, text: `pesan ${i}` });
    assert.ok(t.ok, `giliran ke-${i / 2 + 1} masih boleh`);
    saveReply(db, first.chatId, "ok");
  }
  assert.equal(chatMessages(db, A, first.chatId).length, MAX_CHAT_MESSAGES);
  const over = startTurn(db, { user: A, scope: proj(p1.id), chatId: first.chatId, text: "satu lagi" });
  assert.deepEqual([over.ok, !over.ok && /sudah terlalu panjang/.test(over.error)], [false, true]);
  assert.equal(chatMessages(db, A, first.chatId).length, MAX_CHAT_MESSAGES, "pesan yang ditolak tidak tersimpan");
});

test("akses: chat proyek per divisi, chat umum privat, chat brand per divisi brand", () => {
  const { db, A, p1, p2, proj, user } = seed();
  const W = { id: user("Wawan", "WPB"), agency: "WPB" as const, name: "Wawan", role: "staff" as const };
  const B = { id: user("Budi", "NRT"), agency: "NRT" as const, name: "Budi", role: "staff" as const };
  const S = { id: user("Sasa", "ALL", "admin"), agency: "ALL" as const, name: "Sasa", role: "admin" as const };
  const brandNrt = Number(db.prepare("INSERT INTO brands (name, agency) VALUES ('Robucca','NRT')").run().lastInsertRowid);

  const pc = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "Ide konten" });
  const gc = startTurn(db, { user: A, scope: { kind: "umum" }, chatId: null, text: "Catatan pribadi" });
  const bc = startTurn(db, { user: A, scope: { kind: "brand", brandId: brandNrt }, chatId: null, text: "Tone Robucca" });
  assert.ok(pc.ok && gc.ok && bc.ok);
  assert.deepEqual([pc.scope.kind, gc.scope.kind, bc.scope.kind], ["proyek", "umum", "brand"]);

  const ids = (u: typeof A | typeof W | typeof B | typeof S) => listChats(db, u).map((c) => c.id).sort();
  assert.deepEqual(ids(A), [pc.chatId, gc.chatId, bc.chatId].sort());
  assert.deepEqual(ids(B), [pc.chatId, bc.chatId].sort(), "rekan divisi melihat chat proyek dan brand, bukan chat umum Ana");
  assert.deepEqual(ids(W), [], "divisi lain tidak melihat apa pun");
  assert.deepEqual(ids(S), [pc.chatId, bc.chatId].sort(), "super admin pun tidak melihat chat umum orang lain");
  assert.equal(getChat(db, A, gc.chatId)?.label, "Umum");
  assert.equal(getChat(db, A, bc.chatId)?.label, "Brand Robucca");
  assert.equal(getChat(db, A, pc.chatId)?.label, "SMM Kopi Senja");

  // Divisi lain: tidak bisa membaca, melanjutkan, atau menghapus.
  assert.deepEqual(chatMessages(db, W, pc.chatId), []);
  assert.equal(chatTranscript(db, W, pc.chatId), null);
  const sneak = startTurn(db, { user: W, scope: { kind: "umum" }, chatId: pc.chatId, text: "Menyusup" });
  assert.deepEqual([sneak.ok, !sneak.ok && sneak.error], [false, "Percakapan tidak ditemukan."]);
  assert.equal(deleteChat(db, W, pc.chatId), false);
  assert.equal(deleteChat(db, S, gc.chatId), false, "chat umum hanya bisa dihapus pemiliknya");
  // Chat baru di konteks yang tidak boleh: ditolak dan tidak membuat apa pun.
  const before = db.prepare("SELECT COUNT(*) FROM assistant_chats").pluck().get();
  for (const scope of [proj(p1.id), { kind: "brand", brandId: brandNrt } as Scope, proj(9999)]) {
    const t = startTurn(db, { user: W, scope, chatId: null, text: "Halo" });
    assert.equal(t.ok, false);
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_chats").pluck().get(), before);
  assert.equal(canUseScope(db, W, proj(p2.id)), true);
  db.prepare("UPDATE brands SET archived_at=datetime('now') WHERE id=?").run(brandNrt);
  assert.equal(canUseScope(db, A, { kind: "brand", brandId: brandNrt }), false, "brand diarsip: tidak bisa membuka chat baru");

  // Melanjutkan chat memakai konteks chat itu, bukan konteks yang dikirim browser.
  const cont = startTurn(db, { user: A, scope: proj(p2.id), chatId: pc.chatId, text: "Lanjut" });
  assert.ok(cont.ok);
  assert.deepEqual(cont.scope, proj(p1.id));

  assert.equal(deleteChat(db, A, gc.chatId), true);
  assert.equal(deleteChat(db, B, pc.chatId), true, "rekan divisi boleh menghapus chat proyek");
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_messages WHERE chat_id IN (?, ?)").pluck().get(pc.chatId, gc.chatId), 0, "pesan ikut terhapus");
});

test("chatContext: konteks per jenis chat, akses dicek ulang", () => {
  const { db, A, p1, p2, proj } = seed();
  const brand = Number(db.prepare("INSERT INTO brands (name, agency) VALUES ('Robucca','NRT')").run().lastInsertRowid);
  db.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(brand, p1.id);
  const umum = chatContext(db, A, { kind: "umum" })!;
  assert.equal(umum.kind, "umum");
  assert.equal(umum.brand, null);
  assert.match(umum.context, /Chat umum/);
  assert.ok(umum.context.includes("Ana") && umum.context.includes("Studio Narta"));
  const pr = chatContext(db, A, proj(p1.id))!;
  assert.equal(pr.kind, "proyek");
  assert.ok(pr.context.includes(p1.code));
  assert.equal(pr.brand?.name, "Robucca");
  const br = chatContext(db, A, { kind: "brand", brandId: brand })!;
  assert.equal(br.kind, "brand");
  assert.ok(br.context.includes("Chat tingkat brand Robucca") && br.context.includes(`- ${p1.code}: SMM Kopi Senja`));
  assert.equal(chatContext(db, A, proj(p2.id)), null, "proyek divisi lain");
  assert.equal(chatContext(db, A, proj(9999)), null);
});

test("scopeFromParams: hanya angka yang sah", () => {
  assert.deepEqual(scopeFromParams({ proyek: "12" }), { kind: "proyek", projectId: 12 });
  assert.deepEqual(scopeFromParams({ brand: "3" }), { kind: "brand", brandId: 3 });
  assert.deepEqual(scopeFromParams({ ke: "brand:7", proyek: "1" }), { kind: "brand", brandId: 7 });
  assert.deepEqual(scopeFromParams({ ke: "umum", proyek: "1" }), { kind: "proyek", projectId: 1 });
  for (const bad of [{ proyek: "1; DROP" }, { proyek: "-1" }, { brand: ["1", "2"] }, { ke: "proyek:x" }, {}]) assert.deepEqual(scopeFromParams(bad), { kind: "umum" });
});

test("migrasi: DB lama (project_id wajib) dibangun ulang tanpa kehilangan chat dan pesan", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "asisten-mig-"));
  const file = path.join(dir, "old.db");
  // Buat DB versi baru dulu (semua tabel lain), lalu ganti assistant_chats dengan bentuk lama.
  const fresh = openDb(file);
  fresh.close();
  const raw = new Database(file);
  raw.pragma("foreign_keys = OFF");
  raw.exec(`DROP TABLE assistant_chats;
    CREATE TABLE assistant_chats (id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE, title TEXT NOT NULL,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));`);
  raw.pragma("foreign_keys = ON");
  const u = Number(raw.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana','a@test.id','x','NRT','staff')").run().lastInsertRowid);
  const c = Number(raw.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = Number(raw.prepare("INSERT INTO projects (code, agency, client_id, title, kind, status) VALUES ('NRT-2026-001','NRT',?,'Lama','proyek','draf')").run(c).lastInsertRowid);
  raw.prepare("INSERT INTO assistant_chats (id, project_id, title, created_by, created_at) VALUES (7, ?, 'Chat lama', ?, '2026-12-01 01:00:00')").run(p, u);
  raw.prepare("INSERT INTO assistant_messages (chat_id, role, user_id, body) VALUES (7, 'user', ?, 'Halo'), (7, 'assistant', NULL, 'Hai')").run(u);
  raw.close();

  const db = openDb(file);
  const cols = (db.prepare("PRAGMA table_info(assistant_chats)").all() as { name: string; notnull: number }[]);
  assert.ok(cols.some((x) => x.name === "brand_id"));
  assert.equal(cols.find((x) => x.name === "project_id")?.notnull, 0);
  assert.equal(db.pragma("foreign_keys", { simple: true }), 1, "foreign_keys menyala lagi");
  const A = { id: u, agency: "NRT" as const };
  assert.deepEqual(listChats(db, A).map((x) => [x.id, x.title, x.messages, x.label]), [[7, "Chat lama", 2, "Lama"]]);
  assert.deepEqual(chatMessages(db, A, 7).map((m) => m.body), ["Halo", "Hai"]);
  // FK ke tabel baru tetap jalan: hapus proyek menghapus chat dan pesannya.
  db.prepare("DELETE FROM projects WHERE id=?").run(p);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_messages").pluck().get(), 0);
  assert.throws(() => db.prepare("INSERT INTO assistant_chats (project_id, brand_id, title) VALUES (NULL, NULL, 'x'), (?, 1, 'y')").run(p), /CHECK|FOREIGN/);
  db.close();
  // Dibuka lagi: tidak dibangun ulang dua kali.
  openDb(file).close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("undoTurn: giliran gagal tidak meninggalkan pesan menggantung", () => {
  const { db, ana, A, p1, proj } = seed();
  const fresh = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "Gagal di giliran pertama" });
  assert.ok(fresh.ok);
  undoTurn(db, fresh);
  assert.equal(listChats(db, A, proj(p1.id)).length, 0, "percakapan baru yang gagal ikut dihapus");

  const ok = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "Berhasil" });
  assert.ok(ok.ok);
  saveReply(db, ok.chatId, "Jawaban");
  const second = startTurn(db, { user: A, scope: proj(p1.id), chatId: ok.chatId, text: "Gagal di giliran kedua" });
  assert.ok(second.ok);
  undoTurn(db, second);
  assert.deepEqual(chatMessages(db, A, ok.chatId).map((m) => m.body), ["Berhasil", "Jawaban"], "percakapan lama dan isinya tetap");
});

test("projectContext: hanya catatan proyek, tanpa kontak klien dan tanpa status uang", () => {
  const { db, ana, A, p1, proj } = seed();
  db.prepare("UPDATE projects SET scope='Kelola Instagram dan TikTok', due_date='2026-12-31', status='draf', dp_received=1 WHERE id=?").run(p1.id);
  db.prepare("INSERT INTO tasks (project_id, title, status, due_date, assignee_id) VALUES (?, 'Foto produk', 'dikerjakan', '2026-12-10', ?), (?, 'Sudah beres', 'selesai', NULL, NULL)").run(p1.id, ana, p1.id);
  db.prepare("INSERT INTO content_strategies (project_id, brief, audience, tone, pillars) VALUES (?, 'Kopi susu untuk mahasiswa', 'Mahasiswa Malang', 'Santai', ?)").run(p1.id, JSON.stringify([{ name: "Produk" }, { name: "Edukasi" }]));
  const ctx = projectContext(db, p1.id)!;
  for (const want of ["SMM Kopi Senja", p1.code, "Studio Narta", "Kopi Senja, Malang", "Kelola Instagram dan TikTok", "Mahasiswa Malang", "Pilar: Produk, Edukasi", "- Foto produk [Sedang dikerjakan, tenggat 2026-12-10]"]) {
    assert.ok(ctx.includes(want), `memuat: ${want}`);
  }
  for (const secret of ["0812", "Bu Sari", "Sudah beres", "DP", "dp_received", "2026-12-31", "Draf", "diarsipkan"]) assert.ok(!ctx.includes(secret), `tidak memuat: ${secret}`);
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(p1.id);
  assert.match(projectContext(db, p1.id)!, /Proyek ini sudah diarsipkan/);
  // Kolom pilar yang rusak tidak menggagalkan percakapan.
  db.prepare("UPDATE content_strategies SET pillars='bukan json' WHERE project_id=?").run(p1.id);
  assert.ok(projectContext(db, p1.id)!.includes("Pilar: (kosong)"));
  assert.equal(projectContext(db, 9999), null);
});

test("chatTranscript: penulis tim dibedakan dari asisten, terbatas pada proyeknya, bagian terbaru dipertahankan", () => {
  const { db, ana, A, p1, p2, proj, user } = seed();
  const t = startTurn(db, { user: A, scope: proj(p1.id), chatId: null, text: "Kita pilih konsep B" });
  assert.ok(t.ok);
  saveReply(db, t.chatId, "Baik, konsep B.");
  const tr = chatTranscript(db, A, t.chatId);
  assert.ok(tr);
  assert.equal(tr.messages, 2);
  assert.equal(tr.text, "Ana (tim): Kita pilih konsep B\n\nSora: Baik, konsep B.");
  assert.equal(chatTranscript(db, { id: 999, agency: "WPB" }, t.chatId), null, "divisi lain tidak bisa membaca");
  for (let i = 0; i < 9; i++) saveReply(db, t.chatId, `${"x".repeat(3990)}${i}`);
  const long = chatTranscript(db, A, t.chatId);
  assert.ok(long && long.text.length <= MAX_TRANSCRIPT_CHARS + 60);
  assert.ok(long.text.startsWith("(bagian awal percakapan dipotong)") && long.text.endsWith("8"));
});
