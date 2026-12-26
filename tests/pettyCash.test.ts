import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import { canAccess } from "../lib/access.ts";
import { m } from "../lib/i18n.ts";
import {
  addCategory, addDivision, categoryByName, categoryNamer, createPetty, deleteCategory, deleteDivision, deletePetty, divisionNamer, getPettyEntry, isMonth,
  listCategories, listDivisions, listPetty, mayEditCategories, mayEditDivisions, mayEditPetty, pettyCsv, pettyMonths, renameCategory, renameDivision, summarize, updatePetty, type PettyInput,
} from "../lib/pettyCash.ts";

const TODAY = "2026-12-21";

function seed() {
  const db = openDb(":memory:");
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Dio', 'dio@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Robucca Suhat')").run().lastInsertRowid);
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Furniture", kind: "proyek", year: 2026 }).id;
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "Konten", kind: "retainer", year: 2026 }).id;
  return { db, u, wpb, nrt };
}

const out = (over: Partial<PettyInput> = {}): PettyInput => ({
  kind: "keluar", date: "2026-12-20", amount: "15000", description: "Parkir survei", category: "Parkir & tol", projectId: null, note: null, ...over,
});

test("catat, saldo, dan rekap per bulan per divisi", () => {
  const { db, u, wpb } = seed();
  assert.ok(createPetty(db, "WPB", out({ kind: "isi", amount: "1000000", description: "Isi kas dari Dio", category: null, date: "2026-11-30" }), u, TODAY).ok);
  assert.ok(createPetty(db, "WPB", out({ amount: "200000", description: "Beli lem", category: "Material", projectId: wpb, date: "2026-11-30" }), u, TODAY).ok);
  assert.ok(createPetty(db, "WPB", out(), u, TODAY).ok);
  assert.ok(createPetty(db, "WPB", out({ amount: "50000", description: "Bensin", category: "Transport" }), u, TODAY).ok);
  assert.ok(createPetty(db, "NRT", out({ amount: "999" }), u, TODAY).ok);

  const dec = summarize(db, "WPB", "2026-12");
  assert.equal(dec.balance, 1000000 - 200000 - 15000 - 50000);
  assert.equal(dec.out, 65000);
  assert.equal(dec.topup, 0);
  assert.equal(dec.count, 2);
  assert.deepEqual(dec.byCategory.map((c) => c.category), ["Transport", "Parkir & tol"]);
  // Saldo bulan lalu tidak memasukkan pengeluaran bulan ini.
  assert.equal(summarize(db, "WPB", "2026-11").balance, 800000);
  // Divisi lain tidak tercampur; "semua" menjumlahkan dan memecah per divisi.
  assert.equal(summarize(db, "NRT", "2026-12").balance, -999);
  const all = summarize(db, null, "2026-12");
  assert.equal(all.balance, 735000 - 999);
  assert.deepEqual(all.byAgency.map((b) => b.agency), ["NRT", "WPB"]);

  const rows = listPetty(db, "WPB", "2026-12");
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.agency === "WPB" && r.entry_date.startsWith("2026-12")));
  assert.equal(listPetty(db, "WPB", "2026-11").find((r) => r.category === "Material")?.project_code?.startsWith("WPB"), true);
});

test("validasi input", () => {
  const { db, u, nrt } = seed();
  const err = (i: PettyInput) => { const r = createPetty(db, "WPB", i, u, TODAY); assert.equal(r.ok, false); return (r as { error: string }).error; };
  assert.match(err(out({ kind: "lain" })), /jenis/);
  assert.match(err(out({ date: "2026-12-22" })), /melewati hari ini/);
  assert.match(err(out({ date: "21-12-2026" })), /Tanggal/);
  assert.match(err(out({ amount: "0" })), /Nominal/);
  assert.match(err(out({ amount: "15.000" })), /Nominal/);
  assert.match(err(out({ amount: "-5" })), /Nominal/);
  assert.match(err(out({ description: "   " })), /Keperluan/);
  assert.match(err(out({ category: null })), /kategori/);
  assert.match(err(out({ category: "Hiburan" })), /kategori/);
  // Proyek divisi lain ditolak.
  assert.match(err(out({ projectId: nrt })), /Proyek/);
  // Isi kas tidak butuh kategori dan kategorinya dibuang.
  const r = createPetty(db, "WPB", out({ kind: "isi", category: "ATK", description: "Top up" }), u, TODAY);
  assert.ok(r.ok);
  assert.equal(getPettyEntry(db, (r as { id: number }).id)?.category, null);
});

test("ubah dan hapus", () => {
  const { db, u } = seed();
  const r = createPetty(db, "WPB", out(), u, TODAY);
  assert.ok(r.ok);
  const id = (r as { id: number }).id;
  assert.ok(updatePetty(db, id, out({ amount: "20000", description: "Parkir + tol" }), TODAY).ok);
  assert.equal(getPettyEntry(db, id)?.amount, 20000);
  assert.equal(updatePetty(db, id, out({ amount: "" }), TODAY).ok, false);
  assert.equal(getPettyEntry(db, id)?.amount, 20000);
  assert.equal(updatePetty(db, 9999, out(), TODAY).ok, false);
  assert.ok(deletePetty(db, id));
  assert.equal(getPettyEntry(db, id), null);
});

test("hak ubah: pencatat atau admin divisi", () => {
  const e = { agency: "WPB", created_by: 5 };
  assert.ok(mayEditPetty({ id: 5, role: "staff", agency: "WPB" }, e));
  assert.ok(!mayEditPetty({ id: 6, role: "staff", agency: "WPB" }, e));
  assert.ok(mayEditPetty({ id: 6, role: "admin", agency: "WPB" }, e));
  assert.ok(mayEditPetty({ id: 6, role: "admin", agency: "ALL" }, e));
  assert.ok(!mayEditPetty({ id: 6, role: "admin", agency: "NRT" }, e));
  // Pencatat yang pindah divisi tidak lagi bisa mengubah catatan divisi lamanya.
  assert.ok(!mayEditPetty({ id: 5, role: "staff", agency: "NRT" }, e));
  assert.ok(!mayEditPetty({ id: 5, role: "staff", agency: "WPB" }, { agency: "WPB", created_by: null }));
});

test("CSV aman untuk Excel", () => {
  const { db, u } = seed();
  createPetty(db, "WPB", out({ description: "=HYPERLINK(\"x\")", note: "a, b" }), u, TODAY);
  createPetty(db, "WPB", out({ kind: "isi", amount: "500000", description: "Top up", date: "2026-12-01" }), u, TODAY);
  const csv = pettyCsv(listPetty(db, "WPB", "2026-12"), categoryNamer(db), divisionNamer(db));
  assert.ok(csv.startsWith("\uFEFFTanggal,"));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^2026-12-01,WP Build,Pengisian kas,,Top up,,500000,,,Dio$/); // urut tanggal naik
  assert.ok(lines[2].includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(lines[2].includes(`"a, b"`));
});

const code = (r: { ok: true; code: string } | { ok: false; error: string }) => { assert.ok(r.ok, r.ok ? "" : r.error); return (r as { code: string }).code; };

test("kategori: isi awal sekali saja, tambah, dan pakai", () => {
  const { db, u } = seed();
  assert.deepEqual(listCategories(db).map((c) => c.code), ["Transport", "Parkir & tol", "Konsumsi", "ATK", "Material", "Ongkir", "Lainnya"]);
  assert.equal(categoryNamer(db)("ATK"), "Alat tulis kantor");
  const k = code(addCategory(db, "  Bensin   mobil ", u));
  assert.deepEqual(listCategories(db).slice(-2).map((c) => c.name), ["Bensin mobil", "Lainnya"], "kategori baru sebelum Lainnya");
  assert.ok(createPetty(db, "NRT", out({ category: k }), u, TODAY).ok);
  assert.equal(categoryByName(db, "bensin MOBIL"), k);
  assert.equal(categoryByName(db, "office supplies"), "ATK");
  // Nama kembar (bahasa mana pun), kosong, terlalu panjang, dan pemisah bahasa m().
  for (const bad of ["BENSIN MOBIL", "Meals", "  ", "x".repeat(41)]) assert.equal(addCategory(db, bad, u).ok, false, bad);
  const packed = code(addCategory(db, m("a", "b"), u));
  assert.equal(categoryNamer(db)(packed), "a b", "teks berpemisah bahasa disimpan sebagai nama biasa");
});

test("kategori: ganti nama berlaku di transaksi lama, rekap, dan CSV", () => {
  const { db, u } = seed();
  createPetty(db, "WPB", out({ category: "ATK" }), u, TODAY);
  code(renameCategory(db, "ATK", "Perlengkapan", u));
  const name = categoryNamer(db);
  assert.equal(name(listPetty(db, "WPB", "2026-12")[0].category!), "Perlengkapan");
  assert.equal(name(summarize(db, "WPB", "2026-12").byCategory[0].category), "Perlengkapan");
  assert.match(pettyCsv(listPetty(db, "WPB", "2026-12"), name, divisionNamer(db)), /,Perlengkapan,/);
  // Nama lamanya boleh dipakai kategori lain tanpa tertukar.
  assert.notEqual(code(addCategory(db, "ATK", u)), "ATK");
  assert.equal(name(listPetty(db, "WPB", "2026-12")[0].category!), "Perlengkapan");
  assert.equal(renameCategory(db, "Material", "perlengkapan", u).ok, false);
  assert.ok(renameCategory(db, "ATK", "perlengkapan", u).ok, "ganti huruf besar/kecil namanya sendiri");
  assert.equal(renameCategory(db, "tidak-ada", "X", u).ok, false);
});

test("kategori: hapus mengeluarkannya dari pilihan, transaksi lama utuh", () => {
  const { db, u } = seed();
  const id = (createPetty(db, "WPB", out({ category: "Material" }), u, TODAY) as { id: number }).id;
  code(deleteCategory(db, "Material", u));
  assert.ok(!listCategories(db).some((c) => c.code === "Material"));
  assert.equal(categoryByName(db, "Material"), null);
  assert.equal(createPetty(db, "WPB", out({ category: "Material" }), u, TODAY).ok, false);
  assert.equal(getPettyEntry(db, id)?.category, "Material");
  assert.equal(categoryNamer(db)("Material"), "Material");
  assert.equal(summarize(db, "WPB", "2026-12").byCategory[0].category, "Material");
  // Transaksi lama bisa diubah dengan kategori itu tetap terpasang, tetapi tidak bisa pindah ke kategori terhapus lain.
  assert.ok(updatePetty(db, id, out({ category: "Material", amount: "1" }), TODAY).ok);
  code(deleteCategory(db, "Ongkir", u));
  assert.equal(updatePetty(db, id, out({ category: "Ongkir" }), TODAY).ok, false);
  // Dibuat lagi dengan nama yang sama = kategori yang sama, rekapnya menyatu.
  assert.equal(code(addCategory(db, "material", u)), "Material");
  assert.equal(deleteCategory(db, "tidak-ada", u).ok, false);
  for (const c of listCategories(db).slice(1)) code(deleteCategory(db, c.code, u));
  assert.equal(deleteCategory(db, listCategories(db)[0].code, u).ok, false, "yang terakhir tidak bisa dihapus");
});

test("kategori: hanya admin, dan database lama terisi tanpa mengubah transaksi", () => {
  assert.ok(mayEditCategories({ role: "admin" }));
  assert.ok(!mayEditCategories({ role: "staff" }));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "petty-"));
  try {
    const file = path.join(dir, "t.db");
    let db = openDb(file);
    db.exec("DROP TABLE petty_categories"); // keadaan sebelum fitur ini
    db.prepare("INSERT INTO petty_cash (agency, entry_date, kind, amount, description, category) VALUES ('WPB', '2026-12-01', 'keluar', 5, 'Pulpen', 'ATK')").run();
    db.close();
    db = openDb(file);
    assert.equal(listCategories(db).length, 7);
    assert.equal(categoryNamer(db)(listPetty(db, "WPB", "2026-12")[0].category!), "Alat tulis kantor");
    const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A', 'a@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
    code(deleteCategory(db, "ATK", u));
    db.close();
    db = openDb(file);
    assert.equal(listCategories(db).length, 6, "isi awal tidak kembali saat server menyala lagi");
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("format bulan", () => {
  assert.ok(isMonth("2026-12"));
  assert.ok(!isMonth("2026-13"));
  assert.ok(!isMonth("2026-1"));
  assert.ok(!isMonth(undefined));
});

test("pilihan bulan: dari bulan ini mundur sampai catatan pertama divisi itu", () => {
  const { db, u } = seed();
  assert.deepEqual(pettyMonths(db, null, "2026-12"), ["2026-12"]);
  assert.ok(createPetty(db, "WPB", out({ date: "2025-11-30" }), u, TODAY).ok);
  assert.ok(createPetty(db, "NRT", out({ date: "2026-11-02" }), u, TODAY).ok);
  assert.deepEqual(pettyMonths(db, "NRT", "2026-12"), ["2026-12", "2026-11"]);
  const all = pettyMonths(db, null, "2026-12");
  assert.equal(all.length, 14);
  assert.deepEqual([all[11], all[12], all[13]], ["2026-01", "2025-12", "2025-11"]);
  assert.equal(pettyMonths(db, null, "2050-01").length, 60);
});

test("divisi: tambah, catat, ganti nama, dan hapus", () => {
  const { db, u, nrt } = seed();
  assert.deepEqual(listDivisions(db).map((d) => d.name), ["Studio Narta", "WP Build"]);
  const d = code(addDivision(db, "  Divisi   Uji ", u));
  assert.deepEqual(listDivisions(db).at(-1), { code: d, name: "Divisi Uji", fixed: false });
  for (const bad of ["DIVISI UJI", "wp build", "  ", "x".repeat(41)]) assert.equal(addDivision(db, bad, u).ok, false, bad);

  assert.ok(createPetty(db, d, out({ kind: "isi", amount: "100000", description: "Isi" }), u, TODAY).ok);
  assert.ok(createPetty(db, d, out(), u, TODAY).ok);
  assert.equal(createPetty(db, "d-tidakada", out(), u, TODAY).ok, false);
  assert.equal(createPetty(db, d, out({ projectId: nrt }), u, TODAY).ok, false, "proyek milik divisi lain");
  assert.equal(summarize(db, d, "2026-12").balance, 85000);
  assert.equal(summarize(db, "WPB", "2026-12").count, 0, "tidak tercampur ke divisi lain");
  assert.equal(listPetty(db, null, "2026-12").length, 2);

  code(renameDivision(db, d, "Divisi Baru", u));
  assert.match(pettyCsv(listPetty(db, d, "2026-12"), categoryNamer(db), divisionNamer(db)), /,Divisi Baru,/);
  assert.equal(renameDivision(db, d, "studio narta", u).ok, false);
  assert.ok(renameDivision(db, d, "divisi baru", u).ok, "ganti huruf besar/kecil namanya sendiri");

  assert.equal(deleteDivision(db, d).ok, false, "masih punya transaksi");
  for (const e of listPetty(db, d, "2026-12")) deletePetty(db, e.id);
  code(deleteDivision(db, d));
  assert.equal(listDivisions(db).length, 2);
  // Divisi aplikasi tidak bisa diubah dari kas kecil.
  assert.equal(renameDivision(db, "NRT", "Lain", u).ok, false);
  assert.equal(deleteDivision(db, "WPB").ok, false);
});

test("divisi: hanya super admin yang mengelola, anggota divisi lain tidak punya akses", () => {
  assert.ok(mayEditDivisions({ role: "admin", agency: "ALL" }));
  assert.ok(!mayEditDivisions({ role: "admin", agency: "NRT" }));
  assert.ok(!mayEditDivisions({ role: "staff", agency: "ALL" }));
  assert.ok(!canAccess({ agency: "NRT" }, "d-1"));
  assert.ok(!mayEditPetty({ id: 5, role: "admin", agency: "NRT" }, { agency: "d-1", created_by: 5 }));
});

test("divisi: database lama dilonggarkan tanpa kehilangan transaksi dan buktinya", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "petty-"));
  try {
    const file = path.join(dir, "t.db");
    let db = openDb(file);
    // Keadaan sebelum fitur ini: tanpa petty_divisions, agency dibatasi CHECK.
    db.pragma("foreign_keys = OFF");
    const ddl = db.prepare("SELECT sql FROM sqlite_master WHERE name='petty_cash'").pluck().get() as string;
    db.exec("DROP TABLE petty_cash; DROP TABLE petty_divisions");
    db.exec(ddl.replace("REFERENCES petty_divisions(code)", "CHECK (agency IN ('NRT','WPB'))"));
    db.prepare("INSERT INTO petty_cash (id, agency, entry_date, kind, amount, description, category) VALUES (7, 'WPB', '2026-12-01', 'keluar', 5, 'Pulpen', 'ATK')").run();
    db.prepare("INSERT INTO petty_receipts (entry_id, name, object_key, mime, size_bytes, status) VALUES (7, 'nota.jpg', 'k', 'image/jpeg', 1, 'ready')").run();
    db.close();
    for (let i = 0; i < 2; i++) { // menyala dua kali: migrasi hanya berjalan sekali
      db = openDb(file);
      assert.equal(getPettyEntry(db, 7)?.description, "Pulpen");
      assert.equal(db.prepare("SELECT entry_id FROM petty_receipts").pluck().get(), 7);
      assert.equal(db.pragma("foreign_keys", { simple: true }), 1);
      assert.deepEqual(db.pragma("foreign_key_check"), []);
      assert.equal(listDivisions(db).length, 2);
      assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name IN ('petty_cash_agency_date_idx','petty_cash_project_idx')").pluck().get(), 2);
      if (i === 0) db.close();
    }
    const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A', 'a@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
    assert.ok(createPetty(db, code(addDivision(db, "Divisi Uji", u)), out(), u, TODAY).ok);
    db.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
