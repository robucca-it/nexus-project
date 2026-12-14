import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import {
  MAX_LINE_TOTAL, MAX_QTY_MILLI, MAX_RAB_ITEMS, MAX_UNIT_PRICE, addRabSection, deletePurchase, deleteRabItem, deleteRabSection, fmtQty, fmtRp,
  getRab, insertPurchaseDraft, insertRabDraft, lineTotal, listPurchases, parsePrice, parseQty, qtyInput, rabSnap, savePurchase, saveRabSection,
} from "../lib/budget.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@test.id`, agency).lastInsertRowid);
  const wira = user("Wira", "WPB"), nia = user("Nia", "NRT"), bos = user("Bos", "ALL");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 });
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Taman Bermain", kind: "proyek", year: 2026 });
  return { db, wira, nia, bos, p1: p1.id, p2: p2.id };
}
const row = (description: string | null, unit: string | null, qty: string | null, price: string | null) => ({ description, unit, qty, price });
const noRows = new Map<number, ReturnType<typeof row> & { was: string | null }>();

test("angka: volume seperseribu, harga Rupiah bulat, bentuk lain ditolak", () => {
  assert.deepEqual(parseQty("12.5"), { ok: true, value: 12500 });
  assert.deepEqual(parseQty("0.001"), { ok: true, value: 1 });
  assert.deepEqual(parseQty("9999999.999"), { ok: true, value: MAX_QTY_MILLI });
  assert.deepEqual(parseQty(" 3 "), { ok: true, value: 3000 });
  assert.deepEqual(parseQty(""), { ok: true, value: null });
  assert.deepEqual(parseQty(null), { ok: true, value: null });
  for (const bad of ["12,5", "1.2345", "-1", "1e3", "10000000", ".5", "5.", "1 000", "abc", "0x10"]) assert.deepEqual(parseQty(bad), { ok: false }, bad);

  assert.deepEqual(parsePrice("150000"), { ok: true, value: 150000 });
  assert.deepEqual(parsePrice("99999999999"), { ok: true, value: MAX_UNIT_PRICE });
  assert.deepEqual(parsePrice(""), { ok: true, value: null });
  for (const bad of ["1.500.000", "1500,50", "150000.5", "-5", "100000000000", "Rp 1000", "1e6"]) assert.deepEqual(parsePrice(bad), { ok: false }, bad);

  assert.equal(qtyInput(12500), "12.5");
  assert.equal(qtyInput(3000), "3");
  assert.equal(qtyInput(1), "0.001");
  assert.equal(qtyInput(null), "");
  for (const s of ["12.5", "0.001", "9999999.999", "40"]) assert.equal(qtyInput((parseQty(s) as { value: number }).value), s, "bolak-balik tanpa berubah");
  assert.equal(fmtQty(12500), "12,5");
  assert.equal(fmtRp(1500000), "Rp 1.500.000");
  assert.equal(fmtRp(null), "-");
});

test("jumlah baris: bilangan bulat persis, dibulatkan ke Rupiah terdekat", () => {
  assert.equal(lineTotal(12500, 150000), 1_875_000);
  assert.equal(lineTotal(333, 1000), 333);
  assert.equal(lineTotal(1, 1499), 1, "0,001 x 1.499 = 1,499 -> 1");
  assert.equal(lineTotal(1, 1500), 2, "0,001 x 1.500 = 1,5 -> 2");
  assert.equal(lineTotal(100, 3), 0, "0,1 x 3 = 0,3 -> 0");
  // 0,1 x 3 dan 1,1 x 3 meleset bila dihitung dengan pecahan biner; di sini tidak.
  assert.equal(lineTotal(1100, 300), 330);
  assert.equal(lineTotal(0, 5000), 0);
  assert.equal(lineTotal(null, 5000), null);
  assert.equal(lineTotal(1000, null), null);
  // Hasil kali mentah (1e10 x 1e11) jauh di atas 2^53; hasil akhirnya tetap persis.
  assert.equal(lineTotal(MAX_QTY_MILLI, 99_999), 999_989_999_900);
  assert.ok(Number.isSafeInteger(MAX_RAB_ITEMS * MAX_LINE_TOTAL), "total terbesar yang mungkin masih bilangan bulat aman");
});

test("RAB: kelompok, baris, subtotal, total, dan baris belum lengkap", () => {
  const { db, p1 } = seed();
  const a = addRabSection(db, p1, "  Pekerjaan   persiapan ");
  const b = addRabSection(db, p1, "Pekerjaan lantai");
  assert.ok(a.ok && b.ok);
  assert.equal(addRabSection(db, p1, "  ").ok, false);

  let r = saveRabSection(db, p1, a.id, { name: null, rows: noRows, add: row("Pembersihan lahan", "m2", "120", "15000") });
  assert.deepEqual(r, { ok: true, changed: 0, added: 1, rejected: [] });
  r = saveRabSection(db, p1, a.id, { name: null, rows: noRows, add: row("Direksi keet", "ls", "1", null) });
  assert.ok(r.ok && r.added === 1);
  r = saveRabSection(db, p1, b.id, { name: null, rows: noRows, add: row("Keramik 60x60", "m2", "85.5", "210000") });
  assert.ok(r.ok && r.added === 1);

  const rab = getRab(db, p1);
  assert.deepEqual(rab.sections.map((s) => [s.name, s.items.length, s.subtotal, s.incomplete]), [["Pekerjaan persiapan", 2, 1_800_000, 1], ["Pekerjaan lantai", 1, 17_955_000, 0]]);
  assert.deepEqual([rab.total, rab.items, rab.incomplete], [19_755_000, 3, 1]);
  assert.deepEqual(rab.sections[0].items.map((i) => i.total), [1_800_000, null]);

  // Baris kosong di bawah tidak menambah apa pun; angka tanpa uraian dilaporkan.
  assert.deepEqual(saveRabSection(db, p1, a.id, { name: null, rows: noRows, add: row(null, null, null, null) }), { ok: true, changed: 0, added: 0, rejected: [] });
  const noDesc = saveRabSection(db, p1, a.id, { name: null, rows: noRows, add: row("", "m2", "3", "") });
  assert.ok(noDesc.ok && noDesc.added === 0 && noDesc.rejected.length === 1);
  assert.equal(getRab(db, p1).items, 3);
});

test("RAB: simpan sebagian, baris tidak valid dilaporkan dan tidak mengubah data", () => {
  const { db, p1 } = seed();
  const s = addRabSection(db, p1, "Struktur");
  assert.ok(s.ok);
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Pondasi", "m3", "10", "900000") });
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Sloof", "m3", "4", "1000000") });
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Kolom", "m3", "2", "1000000") });
  const [i1, i2, i3] = getRab(db, p1).sections[0].items;
  const rows = new Map([
    [i1.id, { ...row("Pondasi batu kali", "m3", "12.25", "900000"), was: rabSnap(i1) }],
    [i2.id, { ...row("Sloof", "m3", "4,5", "1000000"), was: rabSnap(i2) }], // koma: ditolak
    [i3.id, { ...row("", "m3", "2", "1000000"), was: rabSnap(i3) }], // uraian dikosongkan: ditolak
  ]);
  const r = saveRabSection(db, p1, s.id, { name: "Pekerjaan struktur", rows, add: row("Balok", "m3", "3", "1e6") });
  assert.ok(r.ok);
  assert.deepEqual([r.changed, r.added], [2, 0], "nama kelompok + satu baris");
  assert.equal(r.rejected.length, 3);
  assert.match(r.rejected[0], /Sloof.*volume/);
  assert.match(r.rejected[1], /Kolom.*uraian/);
  assert.match(r.rejected[2], /Balok.*harga/);
  const after = getRab(db, p1).sections[0];
  assert.equal(after.name, "Pekerjaan struktur");
  assert.deepEqual(after.items.map((i) => [i.description, i.qty_milli, i.unit_price]), [["Pondasi batu kali", 12250, 900000], ["Sloof", 4000, 1000000], ["Kolom", 2000, 1000000]]);

  // Jumlah satu baris di atas Rp 1 triliun ditolak walau volume dan harganya masing-masing sah.
  const big = saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Terlalu besar", "ls", "9999999", "99999999999") });
  assert.ok(big.ok && big.added === 0 && /1 triliun/.test(big.rejected[0]));
});

test("RAB: baris yang tidak disentuh tidak menimpa perubahan orang lain", () => {
  const { db, p1 } = seed();
  const s = addRabSection(db, p1, "Finishing");
  assert.ok(s.ok);
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Cat dinding", "m2", "200", "45000") });
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Plafon", "m2", "80", "120000") });
  const [cat, plafon] = getRab(db, p1).sections[0].items;
  // Ana dan Budi memuat form yang sama. Budi menaikkan harga cat lalu menyimpan.
  const budi = new Map([[cat.id, { ...row("Cat dinding", "m2", "200", "52000"), was: rabSnap(cat) }], [plafon.id, { ...row("Plafon", "m2", "80", "120000"), was: rabSnap(plafon) }]]);
  assert.deepEqual(saveRabSection(db, p1, s.id, { name: "Finishing", rows: budi, add: null }), { ok: true, changed: 1, added: 0, rejected: [] });
  // Ana (form lama) hanya mengubah plafon. Baris cat miliknya masih berisi harga lama.
  const ana = new Map([[cat.id, { ...row("Cat dinding", "m2", "200", "45000"), was: rabSnap(cat) }], [plafon.id, { ...row("Plafon gypsum", "m2", "80", "120000"), was: rabSnap(plafon) }]]);
  assert.deepEqual(saveRabSection(db, p1, s.id, { name: "Finishing", rows: ana, add: null }), { ok: true, changed: 1, added: 0, rejected: [] });
  assert.deepEqual(getRab(db, p1).sections[0].items.map((i) => [i.description, i.unit_price]), [["Cat dinding", 52000], ["Plafon gypsum", 120000]]);
});

test("RAB dan pembelian terikat pada proyeknya", () => {
  const { db, p1, p2 } = seed();
  const s = addRabSection(db, p1, "Atap");
  assert.ok(s.ok);
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Rangka baja ringan", "m2", "60", "185000") });
  const item = getRab(db, p1).sections[0].items[0];
  // Lewat proyek lain: tidak bisa disimpan, diubah, atau dihapus.
  assert.equal(saveRabSection(db, p2, s.id, { name: "Dibajak", rows: noRows, add: row("x", null, null, null) }).ok, false);
  assert.equal(deleteRabItem(db, p2, item.id), false);
  assert.equal(deleteRabSection(db, p2, s.id), false);
  // Id baris dari kelompok lain di dalam `rows` diabaikan.
  const other = addRabSection(db, p2, "Atap p2");
  assert.ok(other.ok);
  const sneaky = new Map([[item.id, { ...row("Dibajak", "m2", "1", "1"), was: null }]]);
  assert.deepEqual(saveRabSection(db, p2, other.id, { name: null, rows: sneaky, add: null }), { ok: true, changed: 0, added: 0, rejected: [] });
  assert.equal(getRab(db, p1).sections[0].items[0].description, "Rangka baja ringan");
  assert.equal(getRab(db, p2).items, 0);

  assert.ok(savePurchase(db, p1, null, { item: "Semen", spec: null, unit: "sak", qty: "40", price: "65000", vendor: null, neededBy: null, status: "rencana", picId: null }).ok);
  const pur = listPurchases(db, p1).rows[0];
  assert.equal(savePurchase(db, p2, pur.id, { item: "Dibajak", spec: null, unit: null, qty: null, price: null, vendor: null, neededBy: null, status: "batal", picId: null }).ok, false);
  assert.equal(deletePurchase(db, p2, pur.id), false);
  assert.equal(listPurchases(db, p1).rows[0].item, "Semen");

  assert.equal(deleteRabItem(db, p1, item.id), true);
  assert.equal(deleteRabSection(db, p1, s.id), true);
  assert.equal(getRab(db, p1).sections.length, 0);
});

test("menghapus kelompok atau proyek ikut menghapus barisnya", () => {
  const { db, p1 } = seed();
  const s = addRabSection(db, p1, "Mekanikal");
  assert.ok(s.ok);
  saveRabSection(db, p1, s.id, { name: null, rows: noRows, add: row("Titik lampu", "titik", "24", "175000") });
  assert.equal(deleteRabSection(db, p1, s.id), true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM rab_items").pluck().get(), 0);
  const s2 = addRabSection(db, p1, "Elektrikal");
  assert.ok(s2.ok);
  saveRabSection(db, p1, s2.id, { name: null, rows: noRows, add: row("Panel", "unit", "1", "4500000") });
  savePurchase(db, p1, null, { item: "Kabel", spec: null, unit: "roll", qty: "3", price: "900000", vendor: null, neededBy: null, status: "rencana", picId: null });
  db.prepare("DELETE FROM projects WHERE id=?").run(p1);
  assert.deepEqual(["rab_sections", "rab_items", "purchases"].map((t) => db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get()), [0, 0, 0]);
});

test("pembelian: validasi, PIC hanya dari divisi proyek, total tanpa yang batal", () => {
  const { db, p1, wira, nia, bos } = seed();
  const base = { spec: null, unit: "sak", vendor: null, neededBy: null, status: "rencana", picId: null };
  assert.equal(savePurchase(db, p1, null, { ...base, item: " ", qty: "1", price: "1" }).ok, false);
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1,5", price: "1" }).ok, false);
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1", price: "65.000" }).ok, false);
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1", price: "1", neededBy: "2026-02-30" }).ok, false);
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1", price: "1", status: "lunas" }).ok, false);
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1", price: "1", picId: nia }).ok, false, "PIC dari divisi lain ditolak");
  assert.equal(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "1", price: "1", picId: 9999 }).ok, false);
  assert.equal(listPurchases(db, p1).rows.length, 0, "yang ditolak tidak tersimpan");

  assert.ok(savePurchase(db, p1, null, { ...base, item: "Semen", qty: "40", price: "65000", picId: wira, neededBy: "2027-01-20" }).ok);
  assert.ok(savePurchase(db, p1, null, { ...base, item: "Keramik", unit: "dus", qty: "30", price: "210000", status: "diterima", picId: bos, neededBy: "2027-01-10", vendor: " Toko  Maju " }).ok);
  assert.ok(savePurchase(db, p1, null, { ...base, item: "Lampu gantung", unit: "bh", qty: "6", price: "850000", status: "batal" }).ok);
  assert.ok(savePurchase(db, p1, null, { ...base, item: "Cat", unit: "pail", qty: "4", price: null, status: "dipesan" }).ok);
  assert.ok(savePurchase(db, p1, null, { ...base, item: "Pasir", unit: "m3", qty: "5", price: "300000", neededBy: "2027-01-05" }).ok);

  const l = listPurchases(db, p1);
  assert.deepEqual(l.rows.map((r) => [r.item, r.status, r.pic]), [["Pasir", "rencana", null], ["Semen", "rencana", "Wira"], ["Cat", "dipesan", null], ["Keramik", "diterima", "Bos"], ["Lampu gantung", "batal", null]]);
  assert.equal(l.rows[3].vendor, "Toko Maju");
  assert.equal(l.total, 40 * 65000 + 30 * 210000 + 5 * 300000, "batal dan yang belum berharga tidak dihitung");
  assert.equal(l.received, 30 * 210000);
  assert.equal(l.incomplete, 1);

  const cat = l.rows[2];
  assert.ok(savePurchase(db, p1, cat.id, { ...base, item: "Cat tembok", unit: "pail", qty: "4", price: "1250000", status: "diterima" }).ok);
  const l2 = listPurchases(db, p1);
  assert.deepEqual([l2.incomplete, l2.received], [0, 30 * 210000 + 4 * 1250000]);
  assert.equal(deletePurchase(db, p1, cat.id), true);
  assert.equal(savePurchase(db, p1, cat.id, { ...base, item: "Cat", qty: null, price: null }).ok, false, "yang sudah dihapus tidak bisa diubah");
});

test("draf AI: hanya teks, angka selalu kosong, dan hanya untuk daftar kosong", () => {
  const { db, p1 } = seed();
  const draft = [
    { name: "Pekerjaan persiapan", items: [{ description: "Pembersihan lahan", unit: "m2" }, { description: "  ", unit: "ls" }] },
    { name: "Kosong", items: [] },
    { name: "Pekerjaan dinding", items: [{ description: "Pasangan bata ringan", unit: "m2" }] },
  ];
  assert.deepEqual(insertRabDraft(db, p1, draft), { ok: true, sections: 2, items: 2 });
  const rab = getRab(db, p1);
  assert.deepEqual(rab.sections.map((s) => s.name), ["Pekerjaan persiapan", "Pekerjaan dinding"]);
  assert.ok(rab.sections.flatMap((s) => s.items).every((i) => i.qty_milli === null && i.unit_price === null && i.ai_generated === 1));
  assert.deepEqual([rab.total, rab.incomplete], [0, 2]);
  assert.equal(insertRabDraft(db, p1, draft).ok, false, "tidak menimpa RAB yang sudah berisi");
  assert.equal(getRab(db, p1).items, 2);

  assert.deepEqual(insertPurchaseDraft(db, p1, [{ item: "Semen", spec: "PCC 40 kg", unit: "sak" }, { item: "", spec: "x", unit: "y" }]), { ok: true, items: 1 });
  const pur = listPurchases(db, p1).rows;
  assert.deepEqual(pur.map((r) => [r.item, r.spec, r.unit, r.qty_milli, r.unit_price, r.vendor, r.status, r.ai_generated]), [["Semen", "PCC 40 kg", "sak", null, null, null, "rencana", 1]]);
  assert.equal(insertPurchaseDraft(db, p1, [{ item: "Pasir", spec: "", unit: "m3" }]).ok, false);
  const { db: db2, p1: q } = seed();
  assert.equal(insertRabDraft(db2, q, [{ name: "x", items: [] }]).ok, false, "draf tanpa isi ditolak dan tidak menyisakan kelompok kosong");
  assert.equal(getRab(db2, q).sections.length, 0);
});
