import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { MAX_CHAT_MESSAGES, MAX_MESSAGE_CHARS, MAX_TRANSCRIPT_CHARS, chatMessages, chatTranscript, deleteChat, listChats, projectContext, saveReply, startTurn, undoTurn } from "../lib/assistant.ts";

function seed() {
  const db = openDb(":memory:");
  const ana = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana','a@test.id','x','NRT','staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name, city, phone, contact_name) VALUES ('Kopi Senja','Malang','0812-000-111','Bu Sari')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi Senja", kind: "retainer", year: 2026 });
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 });
  return { db, ana, p1, p2 };
}

test("giliran percakapan: buat percakapan, simpan jawaban, riwayat berurutan", () => {
  const { db, ana, p1 } = seed();
  const t1 = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "  Minta ide\nkonsep   konten Desember  " });
  assert.ok(t1.ok);
  assert.equal(t1.createdChat, true);
  assert.deepEqual(t1.turns, [{ role: "user", content: "Minta ide\nkonsep   konten Desember" }]);
  saveReply(db, t1.chatId, "Tiga arah: ...");
  const t2 = startTurn(db, { projectId: p1.id, chatId: t1.chatId, userId: ana, text: "Kembangkan arah kedua" });
  assert.ok(t2.ok);
  assert.equal(t2.createdChat, false);
  assert.deepEqual(t2.turns.map((t) => t.role), ["user", "assistant", "user"]);

  const chats = listChats(db, p1.id);
  assert.deepEqual(chats.map((c) => [c.title, c.creator, c.messages]), [["Minta ide konsep konten Desember", "Ana", 3]]);
  const msgs = chatMessages(db, p1.id, t1.chatId);
  assert.deepEqual(msgs.map((m) => [m.role, m.author, m.body]), [["user", "Ana", "Minta ide\nkonsep   konten Desember"], ["assistant", null, "Tiga arah: ..."], ["user", "Ana", "Kembangkan arah kedua"]]);
  assert.match(msgs[0].at, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  // Pertanyaan t2 tidak pernah dijawab (mis. server berhenti di tengah jawaban): giliran berikutnya
  // menggabungnya, supaya riwayat yang dikirim ke AI tetap berselang-seling.
  const t3 = startTurn(db, { projectId: p1.id, chatId: t1.chatId, userId: ana, text: "Halo?" });
  assert.ok(t3.ok);
  assert.deepEqual(t3.turns.map((t) => t.role), ["user", "assistant", "user"]);
  assert.equal(t3.turns[2].content, "Kembangkan arah kedua\n\nHalo?");
});

test("validasi pesan dan batas panjang percakapan", () => {
  const { db, ana, p1 } = seed();
  assert.equal(startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "   " }).ok, false);
  assert.equal(startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "x".repeat(MAX_MESSAGE_CHARS + 1) }).ok, false);
  assert.equal(listChats(db, p1.id).length, 0, "pesan yang ditolak tidak membuat percakapan");
  const first = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "x".repeat(MAX_MESSAGE_CHARS) });
  assert.ok(first.ok);
  saveReply(db, first.chatId, "ok");
  for (let i = 2; i < MAX_CHAT_MESSAGES; i += 2) {
    const t = startTurn(db, { projectId: p1.id, chatId: first.chatId, userId: ana, text: `pesan ${i}` });
    assert.ok(t.ok, `giliran ke-${i / 2 + 1} masih boleh`);
    saveReply(db, first.chatId, "ok");
  }
  assert.equal(chatMessages(db, p1.id, first.chatId).length, MAX_CHAT_MESSAGES);
  const over = startTurn(db, { projectId: p1.id, chatId: first.chatId, userId: ana, text: "satu lagi" });
  assert.deepEqual([over.ok, !over.ok && /sudah panjang/.test(over.error)], [false, true]);
  assert.equal(chatMessages(db, p1.id, first.chatId).length, MAX_CHAT_MESSAGES, "pesan yang ditolak tidak tersimpan");
});

test("percakapan terikat pada proyeknya", () => {
  const { db, ana, p1, p2 } = seed();
  const t = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "Halo" });
  assert.ok(t.ok);
  // Memakai id percakapan proyek lain: ditolak, tidak terbaca, tidak terhapus.
  const cross = startTurn(db, { projectId: p2.id, chatId: t.chatId, userId: ana, text: "Menyusup" });
  assert.deepEqual([cross.ok, !cross.ok && cross.error], [false, "Percakapan tidak ditemukan."]);
  assert.deepEqual(chatMessages(db, p2.id, t.chatId), []);
  assert.equal(deleteChat(db, p2.id, t.chatId), false);
  assert.equal(listChats(db, p2.id).length, 0);
  assert.equal(deleteChat(db, p1.id, t.chatId), true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_messages").pluck().get(), 0, "pesan ikut terhapus");
});

test("undoTurn: giliran gagal tidak meninggalkan pesan menggantung", () => {
  const { db, ana, p1 } = seed();
  const fresh = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "Gagal di giliran pertama" });
  assert.ok(fresh.ok);
  undoTurn(db, fresh);
  assert.equal(listChats(db, p1.id).length, 0, "percakapan baru yang gagal ikut dihapus");

  const ok = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "Berhasil" });
  assert.ok(ok.ok);
  saveReply(db, ok.chatId, "Jawaban");
  const second = startTurn(db, { projectId: p1.id, chatId: ok.chatId, userId: ana, text: "Gagal di giliran kedua" });
  assert.ok(second.ok);
  undoTurn(db, second);
  assert.deepEqual(chatMessages(db, p1.id, ok.chatId).map((m) => m.body), ["Berhasil", "Jawaban"], "percakapan lama dan isinya tetap");
});

test("projectContext: hanya catatan proyek, tanpa kontak klien dan tanpa status uang", () => {
  const { db, ana, p1 } = seed();
  db.prepare("UPDATE projects SET scope='Kelola Instagram dan TikTok', due_date='2026-12-31', dp_received=1 WHERE id=?").run(p1.id);
  db.prepare("INSERT INTO tasks (project_id, title, status, due_date, assignee_id) VALUES (?, 'Foto produk', 'dikerjakan', '2026-12-10', ?), (?, 'Sudah beres', 'selesai', NULL, NULL)").run(p1.id, ana, p1.id);
  db.prepare("INSERT INTO content_strategies (project_id, brief, audience, tone, pillars) VALUES (?, 'Kopi susu untuk mahasiswa', 'Mahasiswa Malang', 'Santai', ?)").run(p1.id, JSON.stringify([{ name: "Produk" }, { name: "Edukasi" }]));
  const ctx = projectContext(db, p1.id)!;
  for (const want of ["SMM Kopi Senja", p1.code, "Studio Narta", "Kopi Senja, Malang", "Kelola Instagram dan TikTok", "Tenggat: 2026-12-31", "Mahasiswa Malang", "Pilar: Produk, Edukasi", "- Foto produk [Dikerjakan, tenggat 2026-12-10]"]) {
    assert.ok(ctx.includes(want), `memuat: ${want}`);
  }
  for (const secret of ["0812", "Bu Sari", "Sudah beres", "DP", "dp_received"]) assert.ok(!ctx.includes(secret), `tidak memuat: ${secret}`);
  // Kolom pilar yang rusak tidak menggagalkan percakapan.
  db.prepare("UPDATE content_strategies SET pillars='bukan json' WHERE project_id=?").run(p1.id);
  assert.ok(projectContext(db, p1.id)!.includes("Pilar: (kosong)"));
  assert.equal(projectContext(db, 9999), null);
});

test("chatTranscript: penulis tim dibedakan dari asisten, terbatas pada proyeknya, bagian terbaru dipertahankan", () => {
  const { db, ana, p1, p2 } = seed();
  const t = startTurn(db, { projectId: p1.id, chatId: null, userId: ana, text: "Kita pilih konsep B" });
  assert.ok(t.ok);
  saveReply(db, t.chatId, "Baik, konsep B.");
  const tr = chatTranscript(db, p1.id, t.chatId);
  assert.ok(tr);
  assert.equal(tr.messages, 2);
  assert.equal(tr.text, "Ana (tim): Kita pilih konsep B\n\nAsisten: Baik, konsep B.");
  assert.equal(chatTranscript(db, p2.id, t.chatId), null, "percakapan proyek lain tidak terbaca");
  for (let i = 0; i < 9; i++) saveReply(db, t.chatId, `${"x".repeat(3990)}${i}`);
  const long = chatTranscript(db, p1.id, t.chatId);
  assert.ok(long && long.text.length <= MAX_TRANSCRIPT_CHARS + 60);
  assert.ok(long.text.startsWith("(bagian awal percakapan dipotong)") && long.text.endsWith("8"));
});
