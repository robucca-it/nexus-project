import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import { TOOLS, TOOL_LABELS, MAX_TOOL_ROUNDS, runTool } from "../lib/assistantTools.ts";
import { approveRevision, createBrand, createEntry, setProjectBrand } from "../lib/brands.ts";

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
  assert.deepEqual(TOOLS.map((t) => t.name), [
    "cari_proyek", "detail_proyek", "daftar_tugas", "daftar_konten", "insight_media_sosial", "siapkan_draf", "usulkan_perubahan", "usulkan_memori",
    "buat_pdf", "pdf_invoice", "baca_pdf", "buat_gambar", "baca_gambar", "cari_pengetahuan", "baca_brand", "daftar_lead", "daftar_invoice", "petty_cash", "anggaran_proyek", "daftar_berkas", "kalender",
  ]);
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
  assert.ok(t.includes("Foto produk") && t.includes("(terlambat)") && t.includes("Caption minggu 3") && !t.includes("Sudah beres"));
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

// ---------------------------------------------------------------- alat pengetahuan dan menu

function seedKnowledge() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string, role = "staff") =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@t.id`, agency, role).lastInsertRowid);
  const A = { id: user("Ana", "NRT"), name: "Ana", agency: "NRT" as const, role: "staff" as const };
  const W = { id: user("Wawan", "WPB"), name: "Wawan", agency: "WPB" as const, role: "staff" as const };
  const nrtAdmin = { id: user("Nadia", "NRT", "admin"), agency: "NRT" as const, role: "admin" as const };
  const S = { id: user("Hans", "ALL", "admin"), name: "Hans", agency: "ALL" as const, role: "admin" as const };
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Robucca')").run().lastInsertRowid);
  const brand = (name: string, fact: string) => {
    const b = createBrand(db, nrtAdmin, { name, agency: "NRT", clientId: null });
    assert.ok(b.ok);
    const e = createEntry(db, nrtAdmin, b.id, "tone_of_voice", { title: `Tone ${name}`, body: fact, sourceKind: "manual" });
    assert.ok(e.ok);
    assert.ok(approveRevision(db, nrtAdmin, e.revisionId).ok);
    return b.id;
  };
  const robucca = brand("Robucca", "Hangat, santai, kopi lokal");
  const lain = brand("Kopi Lain", "Formal dan mewah");
  const n1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Robucca", kind: "retainer", year: 2026 });
  const n2 = createProject(db, { agency: "NRT", clientId: c, title: "Video Kopi Lain", kind: "proyek", year: 2026 });
  const w1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Robucca Malang", kind: "proyek", year: 2026 });
  db.prepare("UPDATE projects SET scope='Konten kopi lokal tiap minggu' WHERE id=?").run(n1.id);
  db.prepare("UPDATE projects SET scope='Video kopi premium' WHERE id=?").run(n2.id);
  db.prepare("UPDATE projects SET scope='Desain kafe kopi 2 lantai' WHERE id=?").run(w1.id);
  assert.ok(setProjectBrand(db, nrtAdmin, n1.id, robucca).ok);
  assert.ok(setProjectBrand(db, nrtAdmin, n2.id, lain).ok);
  db.prepare("INSERT INTO leads (agency, client_name, summary, status) VALUES ('NRT', 'Teh Senja', 'Butuh SMM kopi dan teh', 'baru')").run();
  db.prepare("INSERT INTO leads (agency, client_name, summary, status) VALUES ('WPB', 'Pabrik Rahasia', 'Bangun pabrik kopi', 'deal')").run();
  const inv = (agency: string, seq: number, billed: string, price: number, status: string) => {
    const id = Number(db.prepare("INSERT INTO invoices (agency, year, seq, billed_to, issue_date, status, paid) VALUES (?, 2026, ?, ?, '2026-12-01', ?, 0)").run(agency, seq, billed, status).lastInsertRowid);
    db.prepare("INSERT INTO invoice_items (invoice_id, position, description, unit, qty_milli, unit_price) VALUES (?, 1, 'Jasa', 'paket', 2000, ?)").run(id, price);
  };
  inv("NRT", 1, "Robucca", 1_500_000, "terkirim");
  inv("WPB", 25, "Pabrik Rahasia", 9_000_000, "draf");
  const petty = db.prepare("INSERT INTO petty_cash (agency, entry_date, kind, amount, description, category) VALUES (?, ?, ?, ?, ?, ?)");
  petty.run("NRT", "2026-12-01", "isi", 1_000_000, "Isi kas", null);
  petty.run("NRT", "2026-12-05", "keluar", 50_000, "Parkir shooting", "Parkir & tol");
  petty.run("WPB", "2026-12-05", "keluar", 777_000, "Semen rahasia", "Material");
  const sec = Number(db.prepare("INSERT INTO rab_sections (project_id, name) VALUES (?, 'Struktur')").run(w1.id).lastInsertRowid);
  db.prepare("INSERT INTO rab_items (section_id, description, unit, qty_milli, unit_price) VALUES (?, 'Pondasi', 'm3', 2500, 1000000)").run(sec);
  db.prepare("INSERT INTO purchases (project_id, item, status, qty_milli, unit_price, vendor) VALUES (?, 'Besi 10mm', 'rencana', 10000, 90000, 'TB Jaya')").run(w1.id);
  db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'denah.pdf', 'k1', 'application/pdf', 2048, 'ready')").run(w1.id);
  return { db, A, W, S, robucca, lain, n1, n2, w1 };
}
const CH = (kind: "umum" | "proyek" | "brand", projectId: number | null = null, brandId: number | null = null) => ({ kind, chatId: 0, messageId: 0, projectId, brandId, brandRead: null as number | null });

test("alat baru punya label dan batas putaran 8", () => {
  for (const t of TOOLS) assert.ok(TOOL_LABELS[t.name], `label ${t.name}`);
  assert.equal(MAX_TOOL_ROUNDS, 8);
});

test("cari_pengetahuan: lintas menu, per divisi, tanpa isi kartu brand", () => {
  const { db, A, S, n1, n2, w1 } = seedKnowledge();
  const r = runTool(db, A, CH("umum"), "cari_pengetahuan", { cari: "kopi" }, TODAY);
  assert.equal(r.error, false);
  assert.ok(r.text.includes(n1.code) && r.text.includes(n2.code), "proyek NRT");
  assert.ok(!r.text.includes(w1.code) && !r.text.includes("Pabrik Rahasia"), "data WPB tidak terlihat");
  assert.ok(r.text.includes("Teh Senja"), "lead");
  assert.ok(r.text.includes("Robucca: Tone Robucca"), "judul kartu brand yang cocok");
  assert.ok(!r.text.includes("Hangat, santai"), "isi kartu brand tidak dimuat");
  assert.ok(runTool(db, S, CH("umum"), "cari_pengetahuan", { cari: "kopi" }, TODAY).text.includes(w1.code), "super admin lihat semua");
  assert.equal(runTool(db, A, CH("umum"), "cari_pengetahuan", { cari: "k" }, TODAY).error, true);
  assert.match(runTool(db, A, CH("umum"), "cari_pengetahuan", { cari: "zzz" }, TODAY).text, /Tidak ada/);
});

test("cari_pengetahuan di chat terikat brand: brand lain dan lead tidak ikut", () => {
  const { db, A, robucca, n1, n2 } = seedKnowledge();
  const r = runTool(db, A, CH("proyek", n1.id, robucca), "cari_pengetahuan", { cari: "kopi" }, TODAY).text;
  assert.ok(r.includes(n1.code) && !r.includes(n2.code), "proyek brand lain disaring");
  assert.ok(!r.includes("Kopi Lain") && !r.includes("Teh Senja"));
});

test("baca_brand: hanya chat umum, satu brand per jawaban, per divisi", () => {
  const { db, A, W, robucca, n1 } = seedKnowledge();
  const list = runTool(db, A, CH("umum"), "baca_brand", {}, TODAY);
  assert.ok(list.text.includes("Robucca") && list.text.includes("Kopi Lain"));
  const chat = CH("umum");
  const r = runTool(db, A, chat, "baca_brand", { nama: "robucca" }, TODAY);
  assert.equal(r.error, false);
  assert.ok(r.text.includes("Hangat, santai") && !r.text.includes("Formal dan mewah"));
  assert.equal(chat.brandRead, robucca);
  assert.equal(runTool(db, A, chat, "baca_brand", { nama: "Robucca" }, TODAY).error, false, "brand yang sama boleh dibaca lagi");
  const second = runTool(db, A, chat, "baca_brand", { nama: "Kopi Lain" }, TODAY);
  assert.equal(second.error, true);
  assert.match(second.text, /satu brand/);
  assert.equal(runTool(db, A, CH("proyek", n1.id, robucca), "baca_brand", { nama: "Kopi Lain" }, TODAY).error, true, "chat proyek tidak bisa baca brand lain");
  assert.equal(runTool(db, A, CH("brand", null, robucca), "baca_brand", { nama: "Robucca" }, TODAY).error, true);
  assert.equal(runTool(db, W, CH("umum"), "baca_brand", { nama: "Robucca" }, TODAY).error, true, "brand NRT tidak terlihat oleh WPB");
});

test("daftar_lead, daftar_invoice, petty_cash: disaring per divisi", () => {
  const { db, A, W } = seedKnowledge();
  const l = runTool(db, A, CH("umum"), "daftar_lead", {}, TODAY).text;
  assert.ok(l.includes("Teh Senja") && !l.includes("Pabrik Rahasia"));
  assert.match(runTool(db, A, CH("umum"), "daftar_lead", { status: "deal" }, TODAY).text, /Tidak ada lead/);
  assert.equal(runTool(db, A, CH("umum"), "daftar_lead", { status: "aneh" }, TODAY).error, true);

  const i = runTool(db, A, CH("umum"), "daftar_invoice", {}, TODAY).text;
  assert.ok(i.includes("NRT-INV-0001-2026") && i.includes("Rp 3.000.000") && !i.includes("Pabrik Rahasia"));
  assert.ok(i.includes("Sisa tagihan invoice berstatus Terkirim di daftar ini: Rp 3.000.000"));
  const d = runTool(db, A, CH("umum"), "daftar_invoice", { nomor: "nrt-inv-0001-2026" }, TODAY);
  assert.ok(!d.error && d.text.includes("Jasa: 2 paket x Rp 1.500.000 = Rp 3.000.000"));
  assert.equal(runTool(db, A, CH("umum"), "daftar_invoice", { nomor: "WPB-INV-0025-2026" }, TODAY).error, true, "invoice WPB tidak bisa dibuka NRT");
  assert.ok(runTool(db, W, CH("umum"), "daftar_invoice", { nomor: "WPB-INV-0025-2026" }, TODAY).text.includes("Pabrik Rahasia"));

  const p = runTool(db, A, CH("umum"), "petty_cash", { bulan: "2026-12" }, TODAY).text;
  assert.ok(p.includes("Parkir shooting") && p.includes("Rp 950.000") && !p.includes("Semen rahasia"));
  assert.ok(runTool(db, A, CH("umum"), "petty_cash", {}, TODAY).text.includes("Petty cash 2026-12"), "bawaan bulan ini");
  assert.equal(runTool(db, A, CH("umum"), "petty_cash", { bulan: "12-2026" }, TODAY).error, true);
});

test("anggaran_proyek dan daftar_berkas: proyek WPB, divisi lain = tidak ditemukan", () => {
  const { db, A, W, n1, w1 } = seedKnowledge();
  const b = runTool(db, W, CH("umum"), "anggaran_proyek", { kode_proyek: w1.code }, TODAY);
  assert.equal(b.error, false);
  assert.ok(b.text.includes("Pondasi") && b.text.includes("Rp 2.500.000") && b.text.includes("Besi 10mm") && b.text.includes("TB Jaya"));
  assert.ok(runTool(db, W, CH("proyek", w1.id), "anggaran_proyek", {}, TODAY).text.includes("Pondasi"), "kode kosong = proyek chat");
  assert.equal(runTool(db, A, CH("umum"), "anggaran_proyek", { kode_proyek: w1.code }, TODAY).error, true);
  assert.match(runTool(db, A, CH("umum"), "anggaran_proyek", { kode_proyek: n1.code }, TODAY).text, /hanya ada di proyek WP Build/);
  const f = runTool(db, W, CH("umum"), "daftar_berkas", { kode_proyek: w1.code }, TODAY);
  assert.match(f.text, /id \d+: denah\.pdf/, "id dipakai baca_berkas");
  assert.equal(runTool(db, A, CH("umum"), "daftar_berkas", { kode_proyek: w1.code }, TODAY).error, true);
  assert.equal(runTool(db, A, CH("umum"), "daftar_berkas", {}, TODAY).error, true, "chat umum tanpa kode");
});
