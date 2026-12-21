import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { runTool } from "../lib/assistantTools.ts";
import { undoTurn } from "../lib/assistant.ts";
import {
  approveChange, cancelChange, chatChanges, createChange, getChange, mayDecide, pendingCount, pendingFor, recentFor, rejectChange,
} from "../lib/assistantChanges.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string, role = "staff") =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@t.id`, agency, role).lastInsertRowid);
  const A = { id: user("Ana", "NRT"), name: "Ana", agency: "NRT" as const, role: "staff" as const };
  const B = { id: user("Budi Santoso", "NRT"), name: "Budi Santoso", agency: "NRT" as const, role: "staff" as const };
  const AD = { id: user("Nadia", "NRT", "admin"), name: "Nadia", agency: "NRT" as const, role: "admin" as const };
  const WA = { id: user("Wawan", "WPB", "admin"), name: "Wawan", agency: "WPB" as const, role: "admin" as const };
  const S = { id: user("Hans", "ALL", "admin"), name: "Hans", agency: "ALL" as const, role: "admin" as const };
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Robucca')").run().lastInsertRowid);
  const n1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Robucca", kind: "retainer", year: 2026, dueDate: "2026-12-30" });
  const w1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 });
  const task = Number(db.prepare("INSERT INTO tasks (project_id, title, status, due_date, assignee_id) VALUES (?, 'Foto produk', 'todo', '2026-12-10', ?)").run(n1.id, A.id).lastInsertRowid);
  const wtask = Number(db.prepare("INSERT INTO tasks (project_id, title) VALUES (?, 'Denah')").run(w1.id).lastInsertRowid);
  const chat = (uid: number, kind: "umum" | "proyek" = "umum", projectId: number | null = null) => {
    const chatId = Number(db.prepare("INSERT INTO assistant_chats (project_id, title, created_by) VALUES (?, 'x', ?)").run(projectId, uid).lastInsertRowid);
    const messageId = Number(db.prepare("INSERT INTO assistant_messages (chat_id, role, body, user_id) VALUES (?, 'user', 'q', ?)").run(chatId, uid).lastInsertRowid);
    return { kind, chatId, messageId, projectId };
  };
  return { db, A, B, AD, WA, S, n1, w1, task, wtask, chat };
}

test("staf mengusulkan ubah tugas: data belum berubah, admin divisi menyetujui", () => {
  const { db, A, AD, WA, task, chat } = seed();
  const ch = chat(A.id);
  const r = createChange(db, A, ch, "ubah_tugas", { tugas_id: task, status: "selesai", deadline: "2026-12-12", pic: "budi", alasan: "sudah beres" });
  assert.ok(r.ok, JSON.stringify(r));
  const t0 = db.prepare("SELECT status, due_date, assignee_id FROM tasks WHERE id=?").get(task) as { status: string };
  assert.equal(t0.status, "todo", "belum berubah sebelum disetujui");
  const c = getChange(db, r.id)!;
  assert.match(c.detail, /Status: To do → Selesai/);
  assert.match(c.detail, /PIC: Ana → Budi Santoso/);
  assert.equal(mayDecide(A, c), false, "staf tidak bisa menyetujui usulannya sendiri");
  assert.equal(mayDecide(WA, c), false, "admin divisi lain tidak bisa");
  assert.equal(approveChange(db, A, r.id).ok, false);
  assert.equal(approveChange(db, WA, r.id).ok, false, "admin WPB tidak melihat usulan NRT");
  assert.equal(pendingCount(db, AD), 1);
  assert.equal(pendingCount(db, WA), 0);
  const ok = approveChange(db, AD, r.id);
  assert.ok(ok.ok);
  const t1 = db.prepare("SELECT t.status, t.due_date, u.name FROM tasks t JOIN users u ON u.id=t.assignee_id WHERE t.id=?").get(task) as { status: string; due_date: string; name: string };
  assert.deepEqual(t1, { status: "selesai", due_date: "2026-12-12", name: "Budi Santoso" });
  const after = getChange(db, r.id)!;
  assert.equal(after.status, "disetujui");
  assert.equal(after.decider, "Nadia");
  assert.equal(approveChange(db, AD, r.id).ok, false, "tidak bisa disetujui dua kali");
  assert.equal(recentFor(db, A)[0].id, r.id);
});

test("konflik: data diubah orang lain setelah diusulkan = gagal, tidak menimpa", () => {
  const { db, A, AD, task, chat } = seed();
  const r = createChange(db, A, chat(A.id), "ubah_tugas", { tugas_id: task, status: "review" });
  assert.ok(r.ok);
  db.prepare("UPDATE tasks SET status='dikerjakan' WHERE id=?").run(task);
  const res = approveChange(db, AD, r.id);
  assert.equal(res.ok, false);
  assert.match((res as { error: string }).error, /diubah orang lain/);
  assert.equal(db.prepare("SELECT status FROM tasks WHERE id=?").pluck().get(task), "dikerjakan");
  assert.equal(getChange(db, r.id)!.status, "gagal");
});

test("tambah tugas dan ubah proyek: validasi isian, akses divisi, super admin", () => {
  const { db, A, AD, S, n1, w1, wtask, chat } = seed();
  const ch = chat(A.id, "proyek", n1.id);
  assert.equal(createChange(db, A, ch, "tambah_tugas", {}).ok, false, "judul wajib");
  assert.match((createChange(db, A, ch, "tambah_tugas", { judul: "x", deadline: "besok" }) as { error: string }).error, /YYYY-MM-DD/);
  assert.match((createChange(db, A, ch, "tambah_tugas", { judul: "x", pic: "Wawan" }) as { error: string }).error, /tidak ditemukan/, "PIC divisi lain tidak bisa");
  assert.equal(createChange(db, A, ch, "tambah_tugas", { judul: "x", kode_proyek: w1.code }).ok, false, "proyek WPB tidak terlihat");
  assert.equal(createChange(db, A, ch, "ubah_tugas", { tugas_id: wtask, status: "selesai" }).ok, false, "tugas WPB tidak terlihat");
  assert.equal(createChange(db, A, ch, "hapus_proyek", {}).ok, false, "tidak ada jenis hapus");
  const add = createChange(db, A, ch, "tambah_tugas", { judul: "Shooting reels", deadline: "2026-12-20", pic: "Hans" });
  assert.ok(add.ok);
  assert.ok(approveChange(db, S, add.id).ok, "super admin boleh menyetujui");
  assert.equal(db.prepare("SELECT COUNT(*) FROM tasks WHERE title='Shooting reels' AND due_date='2026-12-20' AND assignee_id=?").pluck().get(S.id), 1);

  assert.equal(createChange(db, A, ch, "ubah_proyek", { status: "draf" }).ok, false, "tidak ada yang berubah");
  const up = createChange(db, A, ch, "ubah_proyek", { status: "berjalan", deadline: "kosong" });
  assert.ok(up.ok);
  assert.match(getChange(db, up.id)!.detail, /DP belum masuk/);
  assert.match(getChange(db, up.id)!.detail, /Deadline: 2026-12-30 → -/);
  assert.ok(approveChange(db, AD, up.id).ok);
  assert.deepEqual(db.prepare("SELECT status, due_date FROM projects WHERE id=?").get(n1.id), { status: "berjalan", due_date: null });
});

test("to-do pribadi: hanya chat umum, disetujui pemiliknya, admin tidak melihat", () => {
  const { db, A, AD, n1, chat } = seed();
  assert.equal(createChange(db, A, chat(A.id, "proyek", n1.id), "tambah_todo", { judul: "Bayar listrik" }).ok, false);
  const r = createChange(db, A, chat(A.id), "tambah_todo", { judul: "Bayar listrik", deadline: "2026-12-24" });
  assert.ok(r.ok);
  assert.equal(pendingFor(db, AD).length, 0, "admin tidak melihat to-do orang lain");
  assert.equal(approveChange(db, AD, r.id).ok, false);
  assert.equal(pendingCount(db, A), 1);
  assert.ok(approveChange(db, A, r.id).ok);
  assert.equal(db.prepare("SELECT COUNT(*) FROM todos WHERE user_id=? AND title='Bayar listrik'").pluck().get(A.id), 1);
});

test("tolak, batal, batas per pertanyaan, jawaban gagal membuang usulan", () => {
  const { db, A, B, AD, task, chat } = seed();
  const ch = chat(A.id);
  const r1 = createChange(db, A, ch, "ubah_tugas", { tugas_id: task, status: "review" });
  const r2 = createChange(db, A, ch, "ubah_tugas", { tugas_id: task, judul: "Foto produk baru" });
  assert.ok(r1.ok && r2.ok);
  assert.equal(cancelChange(db, B, r1.id).ok, false, "orang lain tidak bisa membatalkan");
  assert.ok(cancelChange(db, A, r1.id).ok);
  assert.ok(rejectChange(db, AD, r2.id).ok);
  assert.equal(approveChange(db, AD, r2.id).ok, false, "yang ditolak tidak bisa disetujui");
  assert.equal(db.prepare("SELECT status FROM tasks WHERE id=?").pluck().get(task), "todo");
  for (let i = 0; i < 3; i++) assert.ok(createChange(db, A, ch, "tambah_todo", { judul: `t${i}` }).ok);
  assert.match((createChange(db, A, ch, "tambah_todo", { judul: "t9" }) as { error: string }).error, /Maksimal 5/);
  const ch2 = chat(A.id);
  assert.ok(createChange(db, A, ch2, "tambah_todo", { judul: "dibuang" }).ok);
  undoTurn(db, { chatId: ch2.chatId, messageId: ch2.messageId, createdChat: true });
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_changes WHERE summary LIKE '%dibuang%'").pluck().get(), 0);
  assert.equal(chatChanges(db, ch.chatId).length, 5);
});

test("alat usulkan_perubahan lewat runTool", () => {
  const { db, A, task, chat } = seed();
  const ch = { ...chat(A.id), brandId: null };
  const r = runTool(db, A, ch, "usulkan_perubahan", { jenis: "ubah_tugas", tugas_id: task, status: "review" }, "2026-12-17");
  assert.equal(r.error, false);
  assert.match(r.text, /admin Studio Narta atau super admin/);
  assert.match(runTool(db, A, ch, "daftar_tugas", { sampai: "2026-12-31" }, "2026-12-17").text, new RegExp(`id ${task}:`));
  assert.equal(runTool(db, A, ch, "usulkan_perubahan", { jenis: "ubah_tugas", tugas_id: 999 }, "2026-12-17").error, true);
});
