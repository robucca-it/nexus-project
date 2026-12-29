import { test } from "node:test";
import assert from "./assertId.ts";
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
  const n1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Robucca", kind: "retainer", year: 2026 });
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
  assert.match(c.detail, /Status: Belum dimulai → Selesai/);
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
  assert.match((res as { error: string }).error, /telah diubah sejak usulan|diubah oleh pengguna lain/);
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

  assert.equal(createChange(db, A, ch, "ubah_proyek", { status: "selesai", deadline: "2026-12-31" }).ok, false, "proyek tidak punya status atau tenggat");
  const up = createChange(db, A, ch, "ubah_proyek", { judul: "SMM Robucca 2027", scope: "Kelola Instagram" });
  assert.ok(up.ok);
  assert.match(getChange(db, up.id)!.detail, /Judul: SMM Robucca → SMM Robucca 2027/);
  assert.ok(approveChange(db, AD, up.id).ok);
  const row = () => db.prepare("SELECT title, scope, status FROM projects WHERE id=?").get(n1.id);
  assert.deepEqual(row(), { title: "SMM Robucca 2027", scope: "Kelola Instagram", status: "berjalan" });

  // Usulan lama yang masih menunggu dan berisi status: ditolak utuh, bukan disetujui tanpa efek.
  const old = createChange(db, A, ch, "ubah_proyek", { judul: "Judul lain" });
  assert.ok(old.ok);
  db.prepare("UPDATE assistant_changes SET payload=?, before=? WHERE id=?").run(JSON.stringify({ title: "Judul lain", status: "selesai" }), JSON.stringify({ title: "SMM Robucca 2027", status: "berjalan" }), old.id);
  assert.equal(approveChange(db, AD, old.id).ok, false);
  assert.deepEqual(row(), { title: "SMM Robucca 2027", scope: "Kelola Instagram", status: "berjalan" });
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

// ---------------------------------------------------------------- PR 3: lead, konten, pembelian, invoice, petty cash, brand

function seed3() {
  const base = seed();
  const { db, n1, w1 } = base;
  const lead = Number(db.prepare("INSERT INTO leads (agency, client_name, status) VALUES ('NRT', 'Teh Senja', 'baru')").run().lastInsertRowid);
  const loose = Number(db.prepare("INSERT INTO leads (agency, client_name, status) VALUES (NULL, 'Belum dipilah', 'baru')").run().lastInsertRowid);
  const wlead = Number(db.prepare("INSERT INTO leads (agency, client_name, status) VALUES ('WPB', 'Pabrik', 'baru')").run().lastInsertRowid);
  const content = Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, '2026-12-20', 'IG', 'Reels kopi', 'ide')").run(n1.id).lastInsertRowid);
  const buy = Number(db.prepare("INSERT INTO purchases (project_id, item, status) VALUES (?, 'Besi 10mm', 'rencana')").run(w1.id).lastInsertRowid);
  return { ...base, lead, loose, wlead, content, buy };
}

test("lead: tambah dan ubah, divisi, lead belum dipilah", () => {
  const { db, A, AD, WA, S, lead, loose, wlead, chat } = seed3();
  const ch = chat(A.id);
  const add = createChange(db, A, ch, "tambah_lead", { nama_klien: "Kopi Baru", layanan: "SMM", budget: "sekitar 5 juta" });
  assert.ok(add.ok);
  assert.ok(approveChange(db, AD, add.id).ok);
  assert.deepEqual(db.prepare("SELECT agency, services, budget_text, owner_id FROM leads WHERE client_name='Kopi Baru'").get(), { agency: "NRT", services: "SMM", budget_text: "sekitar 5 juta", owner_id: A.id });
  assert.equal(createChange(db, S, chat(S.id), "tambah_lead", { nama_klien: "X" }).ok, false, "super admin wajib isi divisi");
  assert.equal(createChange(db, A, ch, "ubah_lead", { lead_id: wlead, status: "deal" }).ok, false, "lead WPB tidak terlihat");
  assert.equal(createChange(db, A, ch, "ubah_lead", { lead_id: lead, status: "aneh" }).ok, false);
  const up = createChange(db, A, ch, "ubah_lead", { lead_id: lead, status: "dihubungi", ringkasan: "Sudah telepon" });
  assert.ok(up.ok);
  assert.equal(approveChange(db, WA, up.id).ok, false);
  assert.ok(approveChange(db, AD, up.id).ok);
  assert.deepEqual(db.prepare("SELECT status, summary FROM leads WHERE id=?").get(lead), { status: "dihubungi", summary: "Sudah telepon" });
  const pick = createChange(db, A, ch, "ubah_lead", { lead_id: loose, status: "dihubungi" });
  assert.ok(pick.ok);
  assert.equal(getChange(db, pick.id)!.agency, "NRT", "lead belum dipilah ikut divisi pengusul");
  assert.ok(approveChange(db, AD, pick.id).ok);
  assert.equal(db.prepare("SELECT agency FROM leads WHERE id=?").pluck().get(loose), "NRT");
  // Prospek dihapus selagi usulannya menunggu: usulan gagal dengan pesan jelas dan tidak membuat ulang barisnya.
  const late = createChange(db, A, ch, "ubah_lead", { lead_id: lead, status: "deal" });
  assert.ok(late.ok);
  db.prepare("DELETE FROM leads WHERE id=?").run(lead);
  assert.match((approveChange(db, AD, late.id) as { error: string }).error, /sudah tidak ada/);
  assert.equal(getChange(db, late.id)!.status, "gagal");
  assert.equal(db.prepare("SELECT COUNT(*) FROM leads WHERE id=?").pluck().get(lead), 0);
});

test("konten: status klien tidak bisa diusulkan, konflik dicek", () => {
  const { db, A, AD, content, chat } = seed3();
  const ch = chat(A.id);
  assert.match((createChange(db, A, ch, "ubah_konten", { konten_id: content, status: "disetujui" }) as { error: string }).error, /hanya dari klien/);
  assert.match((createChange(db, A, ch, "ubah_konten", { konten_id: content, jam: "25:00" }) as { error: string }).error, /HH:MM/);
  const r = createChange(db, A, ch, "ubah_konten", { konten_id: content, tanggal: "2026-12-22", jam: "09:30", caption: "Ngopi dulu", status: "draf" });
  assert.ok(r.ok);
  assert.ok(approveChange(db, AD, r.id).ok);
  assert.deepEqual(db.prepare("SELECT publish_date, publish_time, caption, status FROM content_items WHERE id=?").get(content), { publish_date: "2026-12-22", publish_time: "09:30", caption: "Ngopi dulu", status: "draf" });
  const r2 = createChange(db, A, ch, "ubah_konten", { konten_id: content, status: "review_klien" });
  db.prepare("UPDATE content_items SET status='revisi' WHERE id=?").run(content);
  assert.ok(r2.ok);
  assert.equal(approveChange(db, AD, r2.id).ok, false, "klien sudah minta revisi: usulan gagal");
});

test("pembelian: tambah dan ubah di proyek WPB, angka dari isian", () => {
  const { db, A, WA, w1, buy, chat } = seed3();
  const W = { id: WA.id, agency: "WPB" as const, role: "staff" as const };
  const ch = chat(W.id);
  assert.equal(createChange(db, A, chat(A.id), "tambah_pembelian", { kode_proyek: w1.code, barang: "x" }).ok, false, "NRT tidak bisa");
  const add = createChange(db, W, ch, "tambah_pembelian", { kode_proyek: w1.code, barang: "Semen", jumlah: 20, satuan: "sak", harga: 65000, vendor: "TB Jaya" });
  assert.ok(add.ok, JSON.stringify(add));
  assert.match(getChange(db, add.id)!.detail, /Harga satuan: Rp 65.000/);
  assert.equal(createChange(db, W, ch, "tambah_pembelian", { kode_proyek: w1.code, barang: "Pasir", harga: "65.000" }).ok, false, "harga harus bulat");
  assert.ok(approveChange(db, WA, add.id).ok);
  assert.deepEqual(db.prepare("SELECT qty_milli, unit_price, unit, vendor FROM purchases WHERE item='Semen'").get(), { qty_milli: 20000, unit_price: 65000, unit: "sak", vendor: "TB Jaya" });
  const up = createChange(db, W, ch, "ubah_pembelian", { pembelian_id: buy, status: "dipesan", jumlah: 1.5 });
  assert.ok(up.ok);
  assert.ok(approveChange(db, WA, up.id).ok);
  assert.deepEqual(db.prepare("SELECT status, qty_milli, item FROM purchases WHERE id=?").get(buy), { status: "dipesan", qty_milli: 1500, item: "Besi 10mm" });
});

test("invoice: draf dengan nomor otomatis, tidak terkirim; petty cash per divisi", () => {
  const { db, A, AD, n1, chat } = seed3();
  const ch = chat(A.id);
  assert.equal(createChange(db, A, ch, "buat_invoice", { ditagih_ke: "Robucca", baris: [] }).ok, false);
  assert.equal(createChange(db, A, ch, "buat_invoice", { ditagih_ke: "Robucca", baris: [{ uraian: "SMM", jumlah: 1 }] }).ok, false, "harga wajib");
  const inv = createChange(db, A, ch, "buat_invoice", { kode_proyek: n1.code, ditagih_ke: "Robucca", perihal: "SMM Desember", tanggal: "2026-12-20", baris: [{ uraian: "SMM", jumlah: 1, satuan: "bulan", harga: 4500000 }] });
  assert.ok(inv.ok, JSON.stringify(inv));
  assert.equal(db.prepare("SELECT COUNT(*) FROM invoices").pluck().get(), 0, "belum dibuat sebelum disetujui");
  const ok = approveChange(db, AD, inv.id);
  assert.ok(ok.ok);
  assert.match((ok as { message: string }).message, /NRT-INV-0001-2026/);
  assert.deepEqual(db.prepare("SELECT status, share_token, project_id, created_by FROM invoices").get(), { status: "draf", share_token: null, project_id: n1.id, created_by: A.id });

  assert.equal(createChange(db, A, ch, "catat_petty_cash", { jenis: "keluar", nominal: 50000, keperluan: "Parkir" }).ok, false, "kategori wajib untuk keluar");
  const noCat = createChange(db, A, ch, "catat_petty_cash", { jenis: "keluar", nominal: 50000, keperluan: "Parkir", kategori: "Hiburan" });
  assert.match(noCat.ok ? "" : noCat.error, /Transportasi, Parkir & tol/, "pilihan kategori disebutkan");
  assert.equal(createChange(db, A, ch, "catat_petty_cash", { jenis: "keluar", nominal: 50000, keperluan: "Parkir", kategori: "Parkir & tol", tanggal: "2999-01-01" }).ok, false, "tanggal masa depan");
  const pc = runTool(db, A, { ...ch, brandId: null }, "usulkan_perubahan", { jenis: "catat_petty_cash", jenis_kas: "keluar", nominal: 50000, keperluan: "Parkir shooting", kategori: "Parkir & tol", tanggal: "2026-12-20" }, "2026-12-21");
  assert.equal(pc.error, false, pc.text);
  assert.equal(db.prepare("SELECT COUNT(*) FROM petty_cash").pluck().get(), 0, "validasi tidak menyimpan");
  const id = (db.prepare("SELECT id FROM assistant_changes WHERE kind='catat_petty_cash'").pluck().get() as number);
  assert.ok(approveChange(db, AD, id).ok);
  assert.deepEqual(db.prepare("SELECT agency, kind, amount, category, created_by FROM petty_cash").get(), { agency: "NRT", kind: "keluar", amount: 50000, category: "Parkir & tol", created_by: A.id });
});

test("usulkan_memori: masuk antrean brand sebagai draf, satu brand per jawaban", async () => {
  const { db, A, AD, chat } = seed3();
  const { createBrand, listEntries } = await import("../lib/brands.ts");
  const b1 = createBrand(db, AD, { name: "Robucca", agency: "NRT", clientId: null });
  const b2 = createBrand(db, AD, { name: "Lain", agency: "NRT", clientId: null });
  assert.ok(b1.ok && b2.ok);
  const ch = { ...chat(A.id), brandId: null, brandRead: null as number | null };
  assert.equal(runTool(db, A, ch, "usulkan_memori", { brand: "Robucca", kategori: "aneh", judul: "x", isi: "y" }, "2026-12-21").error, true);
  const r = runTool(db, A, ch, "usulkan_memori", { brand: "Robucca", kategori: "tone_of_voice", judul: "Tone", isi: "Hangat dan santai" }, "2026-12-21");
  assert.equal(r.error, false, r.text);
  const e = listEntries(db, AD, b1.id);
  assert.equal(e.length, 1);
  assert.equal(e[0].status, "draf");
  assert.equal(runTool(db, A, ch, "usulkan_memori", { brand: "Lain", kategori: "tone_of_voice", judul: "T", isi: "Formal" }, "2026-12-21").error, true, "brand kedua di jawaban yang sama ditolak");
  assert.equal(runTool(db, A, { ...chat(A.id), kind: "proyek" as const, brandId: null }, "usulkan_memori", { kategori: "tone_of_voice", judul: "T", isi: "x" }, "2026-12-21").error, true, "chat proyek tanpa brand");
});
