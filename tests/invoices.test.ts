import { test } from "node:test";
import assert from "./assertId.ts";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDb, createProject, getSetting, setSetting } from "../lib/db.ts";
import {
  computeTotals, createInvoice, createInvoiceLink, deleteInvoice, findSharedInvoice, getInvoice, getProfile, invoiceCode, invoiceNo,
  deleteProfile, listInvoices, listProfiles, nextInvoiceSeq, parseTaxPct, profileReady, revokeInvoiceLink, saveProfile, setInvoicePhotos, setInvoiceStatus, setMainProfile,
  sharedPhotoKey, updateInvoice, type InvoiceInput,
} from "../lib/invoices.ts";

function seed() {
  const db = openDb(":memory:");
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Dio', 'dio@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Robucca Suhat')").run().lastInsertRowid);
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Furniture", kind: "proyek", year: 2026 }).id;
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "Konten", kind: "retainer", year: 2026 }).id;
  return { db, u, wpb, nrt };
}

// Contoh invoice WPB-INV-0025-2026 dari Hans.
const sample = (over: Partial<InvoiceInput> = {}): InvoiceInput => ({
  agency: "WPB", seq: "25", projectId: null, billedTo: "ROBUCCA SUHAT", subject: "Perbaikan & pembelian furniture",
  issueDate: "2026-10-23", dueDate: null, note: null, discount: null, taxPct: null, paid: null,
  items: [
    { description: "Pembelian material & pergantian cushion", unit: "Set", qty: "1", price: "2500000" },
    { description: "Jasa pengerjaan", unit: "Lot", qty: "5", price: "310000" },
    { description: "Pembelian coffee table", unit: "Pc", qty: "1", price: "700000" },
    { description: "Pickup & Delivery", unit: "Rit", qty: "5", price: "110000" },
    { description: "", unit: "", qty: "", price: "" },
  ],
  ...over,
});

test("nomor dan total sesuai contoh invoice WP Build", () => {
  const { db, u } = seed();
  const r = createInvoice(db, sample(), u);
  assert.ok(r.ok);
  const inv = getInvoice(db, r.id)!;
  assert.equal(inv.no, "INV-0025-2026");
  assert.equal(inv.code, "WPB-INV-0025-2026");
  assert.equal(inv.items.length, 4, "baris kosong dilewati");
  assert.equal(inv.totals.subtotal, 5_300_000);
  assert.equal(inv.totals.due, 5_300_000);
  assert.equal(nextInvoiceSeq(db, "WPB", 2026), 26);
  assert.equal(nextInvoiceSeq(db, "NRT", 2026), 1, "nomor urut per divisi");
  assert.equal(invoiceNo(3, 2027), "INV-0003-2027");
  assert.equal(invoiceCode("NRT", 3, 2027), "NRT-INV-0003-2027");
});

test("nomor kosong = berikutnya; nomor dobel di divisi yang sama ditolak, di divisi lain boleh", () => {
  const { db, u } = seed();
  assert.ok(createInvoice(db, sample(), u).ok);
  const auto = createInvoice(db, sample({ seq: null }), u);
  assert.ok(auto.ok && getInvoice(db, auto.id)!.seq === 26);
  const dup = createInvoice(db, sample(), u);
  assert.deepEqual(dup, { ok: false, error: "Nomor invoice tersebut sudah digunakan di divisi ini tahun ini." });
  assert.ok(createInvoice(db, sample({ agency: "NRT" }), u).ok);
});

test("diskon, pajak, dan DP dihitung di server", () => {
  const t = computeTotals([{ qty_milli: 2000, unit_price: 1_000_000 }], 100_000, 1100, 500_000);
  assert.deepEqual(t, { subtotal: 2_000_000, discount: 100_000, taxable: 1_900_000, tax: 209_000, total: 2_109_000, paid: 500_000, due: 1_609_000 });
  assert.deepEqual(parseTaxPct("11"), { ok: true, value: 1100 });
  assert.deepEqual(parseTaxPct("1,5"), { ok: true, value: 150 });
  assert.deepEqual(parseTaxPct(""), { ok: true, value: 0 });
  for (const bad of ["101", "-1", "abc", "1.234"]) assert.deepEqual(parseTaxPct(bad), { ok: false }, bad);
});

test("isian salah ditolak dengan pesan jelas", () => {
  const { db, u } = seed();
  const bad = (over: Partial<InvoiceInput>) => { const r = createInvoice(db, sample(over), u); assert.equal(r.ok, false); return r.ok ? "" : r.error; };
  assert.match(bad({ billedTo: "  " }), /klien/);
  assert.match(bad({ issueDate: "2026-02-30" }), /Tanggal/);
  assert.match(bad({ dueDate: "2026-10-01" }), /Jatuh tempo/);
  assert.match(bad({ items: [] }), /minimal satu/);
  assert.match(bad({ items: [{ description: "X", unit: null, qty: "0", price: "1" }] }), /Baris 1: jumlah/);
  assert.match(bad({ items: [{ description: "X", unit: null, qty: "1", price: "1.000" }] }), /Baris 1: harga/);
  assert.match(bad({ items: [{ description: "", unit: null, qty: "1", price: "1" }] }), /Baris 1: uraian wajib diisi/);
  assert.match(bad({ discount: "9999999" }), /Diskon/);
  assert.match(bad({ paid: "9999999" }), /dibayar/);
  assert.match(bad({ seq: "0" }), /Nomor/);
  assert.match(bad({ projectId: 999 }), /Proyek/);
});

test("proyek harus milik divisi invoice; ganti proyek menghapus foto lama", () => {
  const { db, u, wpb, nrt } = seed();
  assert.equal(createInvoice(db, sample({ projectId: nrt }), u).ok, false);
  const r = createInvoice(db, sample({ projectId: wpb }), u);
  assert.ok(r.ok);
  const f = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'a.jpg', 'k1', 'image/jpeg', 10, 'ready')").run(wpb).lastInsertRowid);
  const pdf = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'a.pdf', 'k2', 'application/pdf', 10, 'ready')").run(wpb).lastInsertRowid);
  assert.deepEqual(setInvoicePhotos(db, r.id, [f, pdf, 12345]), { ok: true, n: 1 });
  assert.deepEqual(getInvoice(db, r.id)!.photos, [f]);
  assert.ok(updateInvoice(db, r.id, { ...sample(), projectId: null }).ok);
  assert.deepEqual(getInvoice(db, r.id)!.photos, []);
});

test("link klien: hanya terkirim/lunas, bisa dicabut, foto hanya yang dipilih", () => {
  const { db, u, wpb } = seed();
  const r = createInvoice(db, sample({ projectId: wpb }), u);
  assert.ok(r.ok);
  const f = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'a.jpg', 'obj-a', 'image/jpeg', 10, 'ready')").run(wpb).lastInsertRowid);
  const g = Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'b.jpg', 'obj-b', 'image/jpeg', 10, 'ready')").run(wpb).lastInsertRowid);
  setInvoicePhotos(db, r.id, [f]);
  const token = createInvoiceLink(db, r.id)!;
  assert.equal(findSharedInvoice(db, token), null, "draf tidak terbuka");
  setInvoiceStatus(db, r.id, "terkirim");
  assert.equal(findSharedInvoice(db, token)?.id, r.id);
  assert.equal(sharedPhotoKey(db, token, f), "obj-a");
  assert.equal(sharedPhotoKey(db, token, g), null, "foto proyek yang tidak dipilih tertutup");
  assert.equal(findSharedInvoice(db, token, new Date(Date.now() + 61 * 86_400_000)), null, "kedaluwarsa");
  setInvoiceStatus(db, r.id, "batal");
  assert.equal(findSharedInvoice(db, token), null, "batal tertutup");
  setInvoiceStatus(db, r.id, "lunas");
  assert.ok(revokeInvoiceLink(db, r.id));
  assert.equal(findSharedInvoice(db, token), null);
  assert.equal(findSharedInvoice(db, "bukan token"), null);
  assert.equal(setInvoiceStatus(db, r.id, "hilang"), false);
});

test("hanya draf yang bisa dihapus; invoice tetap ada saat proyek dihapus", () => {
  const { db, u, wpb } = seed();
  const a = createInvoice(db, sample({ projectId: wpb }), u), b = createInvoice(db, sample({ seq: "26" }), u);
  assert.ok(a.ok && b.ok);
  setInvoiceStatus(db, b.id, "terkirim");
  assert.equal(deleteInvoice(db, b.id).ok, false);
  assert.ok(deleteInvoice(db, a.id).ok);
  const c = createInvoice(db, sample({ seq: "27", projectId: wpb }), u);
  assert.ok(c.ok);
  db.prepare("DELETE FROM projects WHERE id=?").run(wpb);
  assert.equal(getInvoice(db, c.id)!.project_id, null);
  assert.deepEqual(listInvoices(db, "WPB").map((x) => x.no), ["INV-0027-2026", "INV-0026-2026"]);
  assert.equal(listInvoices(db, "NRT").length, 0);
  assert.equal(listInvoices(db, "WPB")[0].total, 5_300_000);
});

test("profil divisi tersimpan terpisah per divisi", () => {
  const { db, u } = seed();
  assert.equal(profileReady(getProfile(db, "WPB")), false);
  assert.ok(saveProfile(db, "WPB", null, { bank: "BCA", account_no: "123", account_name: "Dio", email: null }, u).ok);
  assert.equal(profileReady(getProfile(db, "WPB")), true);
  assert.equal(getProfile(db, "WPB").email, "");
  assert.equal(profileReady(getProfile(db, "NRT")), false);
});

const acc = (bank: string) => ({ bank, account_no: "123", account_name: "Dio" });

test("banyak rekening per divisi: invoice memakai pilihannya, ganti utama tidak mengubah invoice lama", () => {
  const { db, u } = seed();
  const early = createInvoice(db, sample({ seq: "1" }), u);
  assert.ok(early.ok);
  assert.equal(getInvoice(db, early.id)!.profile_id, null);
  const [a, b, c] = ["BCA", "Mandiri", "BRI"].map((x) => { const r = saveProfile(db, "WPB", null, acc(x), u); assert.ok(r.ok); return r.id; });
  const nrt = saveProfile(db, "NRT", null, acc("BNI"), u);
  assert.ok(nrt.ok);
  assert.deepEqual(listProfiles(db, "WPB").map((p) => [p.id, p.is_main, p.used]), [[a, 1, 1], [b, 0, 0], [c, 0, 0]], "invoice lama ikut profil pertama");

  const def = createInvoice(db, sample({ seq: "2" }), u), pick = createInvoice(db, sample({ seq: "3", profileId: c }), u);
  assert.ok(def.ok && pick.ok);
  const bank = (id: number) => getProfile(db, "WPB", getInvoice(db, id)!.profile_id).bank;
  assert.equal(bank(def.id), "BCA");
  assert.equal(bank(pick.id), "BRI");
  assert.ok(setMainProfile(db, "WPB", b));
  assert.equal(getProfile(db, "WPB").bank, "Mandiri");
  assert.equal(bank(early.id), "BCA");
  assert.equal(bank(def.id), "BCA");
  assert.ok(updateInvoice(db, pick.id, sample({ seq: "3" })).ok);
  assert.equal(bank(pick.id), "BRI", "ubah tanpa pilihan = rekening tetap");
  assert.ok(updateInvoice(db, pick.id, sample({ seq: "3", profileId: a })).ok);
  assert.equal(bank(pick.id), "BCA");

  // Rekening divisi lain tidak bisa dipakai, diubah, dijadikan utama, atau dihapus.
  assert.equal(createInvoice(db, sample({ seq: "4", profileId: nrt.id }), u).ok, false);
  assert.equal(updateInvoice(db, pick.id, sample({ seq: "3", profileId: nrt.id })).ok, false);
  assert.equal(getProfile(db, "WPB", nrt.id).bank, "Mandiri");
  assert.equal(saveProfile(db, "WPB", nrt.id, acc("X"), u).ok, false);
  assert.equal(setMainProfile(db, "WPB", nrt.id), false);
  assert.equal(deleteProfile(db, "WPB", nrt.id).ok, false);
  assert.equal(getProfile(db, "NRT").bank, "BNI");
});

test("hapus rekening: yang dipakai invoice dan yang utama ditolak; isian wajib diperiksa", () => {
  const { db, u } = seed();
  const add = (x: string) => { const r = saveProfile(db, "WPB", null, acc(x), u); assert.ok(r.ok); return r.id; };
  const a = add("BCA"), b = add("Mandiri"), c = add("BRI");
  assert.ok(createInvoice(db, sample({ profileId: b }), u).ok);
  const err = (id: number) => { const r = deleteProfile(db, "WPB", id); assert.equal(r.ok, false); return r.ok ? "" : r.error; };
  assert.match(err(b), /digunakan di 1 invoice/);
  assert.match(err(a), /utama/);
  assert.ok(deleteProfile(db, "WPB", c).ok);
  assert.equal(listProfiles(db, "WPB").length, 2);
  assert.equal(saveProfile(db, "WPB", null, { bank: "BCA", account_no: " ", account_name: "Dio" }, u).ok, false);
});

test("migrasi: rekening lama di settings menjadi profil utama dan invoice lama terikat ke sana", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "inv-"));
  const file = path.join(dir, "t.db");
  try {
    let db = openDb(file);
    const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Dio', 'dio@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
    const inv = createInvoice(db, sample(), u);
    assert.ok(inv.ok);
    // Kembalikan ke bentuk database lama: tanpa kolom profile_id dan tanpa tabel profil.
    db.exec("DROP INDEX invoices_profile_idx; ALTER TABLE invoices DROP COLUMN profile_id; DROP TABLE invoice_profiles");
    setSetting(db, "invoice_profile_WPB", JSON.stringify({ ...acc("BCA"), signer: "Dio" }), u);
    setSetting(db, "invoice_profile_NRT", "rusak", u);
    db.close();
    for (let n = 0; n < 2; n++) {
      db = openDb(file);
      const all = listProfiles(db, "WPB");
      assert.equal(all.length, 1, "dibuka berulang tidak menggandakan");
      assert.deepEqual([all[0].bank, all[0].signer, all[0].is_main, all[0].used], ["BCA", "Dio", 1, 1]);
      assert.equal(getInvoice(db, inv.id)!.profile_id, all[0].id);
      assert.equal(listProfiles(db, "NRT").length, 0);
      assert.equal(getSetting(db, "invoice_profile_WPB"), undefined);
      db.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
