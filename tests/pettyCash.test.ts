import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import {
  createPetty, deletePetty, getPettyEntry, isMonth, listPetty, mayEditPetty, pettyCsv, summarize, updatePetty, type PettyInput,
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
  const csv = pettyCsv(listPetty(db, "WPB", "2026-12"));
  assert.ok(csv.startsWith("\uFEFFTanggal,"));
  const lines = csv.trim().split("\r\n");
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^2026-12-01,WPB,Pengisian kas,,Top up,,500000,,,Dio$/); // urut tanggal naik
  assert.ok(lines[2].includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(lines[2].includes(`"a, b"`));
});

test("format bulan", () => {
  assert.ok(isMonth("2026-12"));
  assert.ok(!isMonth("2026-13"));
  assert.ok(!isMonth("2026-1"));
  assert.ok(!isMonth(undefined));
});
