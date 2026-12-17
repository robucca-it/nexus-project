import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { TOOLS, runTool } from "../lib/assistantTools.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@t.id`, agency).lastInsertRowid);
  const ana = user("Ana", "NRT");
  const budi = user("Budi", "NRT");
  const wawan = user("Wawan", "WPB");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const n1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi Senja", kind: "retainer", year: 2026, dueDate: "2026-12-30" });
  const n2 = createProject(db, { agency: "NRT", clientId: c, title: "Foto 50% diskon_", kind: "proyek", year: 2026 });
  const w1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Rahasia", kind: "proyek", year: 2026 });
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(n2.id);
  const task = db.prepare("INSERT INTO tasks (project_id, title, status, due_date, assignee_id) VALUES (?, ?, ?, ?, ?)");
  task.run(n1.id, "Foto produk", "dikerjakan", "2026-12-10", ana);
  task.run(n1.id, "Caption minggu 3", "belum", "2026-12-20", budi);
  task.run(n1.id, "Sudah beres", "selesai", "2026-12-05", ana);
  task.run(w1.id, "Gambar denah rahasia", "belum", "2026-12-12", wawan);
  db.prepare("INSERT INTO todos (user_id, title, due_date) VALUES (?, 'Bayar listrik pribadi', '2026-12-15')").run(ana);
  const A = { id: ana, name: "Ana", agency: "NRT" as const };
  const S = { id: user("Sasa", "ALL"), name: "Sasa", agency: "ALL" as const };
  return { db, A, S, n1, n2, w1 };
}
const TODAY = "2026-12-17";
const C = (kind: "umum" | "proyek" | "brand") => ({ kind, chatId: 0, messageId: 0, projectId: null });

test("definisi alat: nama unik, skema objek", () => {
  assert.deepEqual(TOOLS.map((t) => t.name), ["cari_proyek", "detail_proyek", "daftar_tugas", "daftar_konten", "siapkan_draf", "kalender"]);
  for (const t of TOOLS) assert.equal(t.input_schema.type, "object");
});

test("cari_proyek: hanya divisi sendiri, saring status, kata kunci aman", () => {
  const { db, A, S, n1, w1 } = seed();
  const all = runTool(db, A, C("umum"), "cari_proyek", {}, TODAY);
  assert.ok(all.text.includes(n1.code) && !all.text.includes(w1.code) && !all.text.includes("Foto 50%"), "proyek selesai disembunyikan, WPB tidak terlihat");
  assert.ok(runTool(db, A, C("umum"), "cari_proyek", { semua_status: true }, TODAY).text.includes("Foto 50% diskon_"));
  // % dan _ diperlakukan huruf biasa, bukan wildcard.
  assert.match(runTool(db, A, C("umum"), "cari_proyek", { cari: "%", semua_status: true }, TODAY).text, /Foto 50%/);
  assert.match(runTool(db, A, C("umum"), "cari_proyek", { cari: "50_" }, TODAY).text, /Tidak ada proyek/);
  assert.match(runTool(db, A, C("umum"), "cari_proyek", { cari: "Rahasia" }, TODAY).text, /Tidak ada proyek/);
  assert.ok(runTool(db, S, C("umum"), "cari_proyek", { cari: "Rahasia" }, TODAY).text.includes(w1.code), "super admin melihat semua");
});

test("detail_proyek dan daftar_tugas: proyek divisi lain = tidak ditemukan", () => {
  const { db, A, n1, w1 } = seed();
  const d = runTool(db, A, C("umum"), "detail_proyek", { kode: n1.code.toLowerCase() }, TODAY);
  assert.equal(d.error, false);
  assert.ok(d.text.includes("SMM Kopi Senja") && d.text.includes("Foto produk"));
  for (const r of [runTool(db, A, C("umum"), "detail_proyek", { kode: w1.code }, TODAY), runTool(db, A, C("umum"), "daftar_tugas", { kode_proyek: w1.code }, TODAY), runTool(db, A, C("umum"), "detail_proyek", { kode: "NRT-2026-999" }, TODAY)]) {
    assert.deepEqual([r.error, r.text], [true, "Proyek tidak ditemukan atau tidak bisa diakses pengguna ini."]);
  }
  const t = runTool(db, A, C("umum"), "daftar_tugas", { kode_proyek: n1.code }, TODAY).text;
  assert.ok(t.includes("Foto produk") && t.includes("(telat)") && t.includes("Caption minggu 3") && !t.includes("Sudah beres"));
  const mine = runTool(db, A, C("umum"), "daftar_tugas", { kode_proyek: n1.code, hanya_saya: true }, TODAY).text;
  assert.ok(mine.includes("Foto produk") && !mine.includes("Caption"));
  const soon = runTool(db, A, C("umum"), "daftar_tugas", { sampai: "2026-12-18" }, TODAY).text;
  assert.ok(soon.includes("Foto produk") && !soon.includes("Caption") && !soon.includes("denah rahasia"));
  assert.ok(runTool(db, A, C("umum"), "daftar_tugas", { sampai: "bukan tanggal" }, TODAY).text.includes("sampai 2026-12-31"), "bawaan 14 hari");
});

test("kalender: to-do pribadi hanya di chat umum", () => {
  const { db, A } = seed();
  const umum = runTool(db, A, C("umum"), "kalender", { bulan: "2026-12" }, TODAY).text;
  assert.ok(umum.includes("Bayar listrik pribadi") && umum.includes("Foto produk") && umum.includes("Deadline proyek"));
  assert.ok(!umum.includes("denah rahasia"));
  for (const kind of ["proyek", "brand"] as const) assert.ok(!runTool(db, A, C(kind), "kalender", { bulan: "2026-12" }, TODAY).text.includes("Bayar listrik"), `chat ${kind} tanpa to-do`);
  assert.equal(runTool(db, A, C("umum"), "kalender", { bulan: "Desember" }, TODAY).error, true);
});

test("alat tak dikenal dan isian rusak tidak melempar", () => {
  const { db, A } = seed();
  assert.equal(runTool(db, A, C("umum"), "hapus_proyek", {}, TODAY).error, true);
  assert.equal(runTool(db, A, C("umum"), "cari_proyek", null, TODAY).error, false);
  assert.equal(runTool(db, A, C("umum"), "detail_proyek", { kode: 42 }, TODAY).error, true);
});
