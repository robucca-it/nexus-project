import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../lib/db.ts";
import { getBudget, setBudget } from "../lib/aiUsage.ts";
import { DEFAULT_KURS, getKurs, parseRupiah, rp, rupiahToUsdInput, setKurs } from "../lib/money.ts";

function seed() {
  const db = openDb(":memory:");
  const ana = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana', 'ana@test.id', 'x', 'NRT', 'admin')").run().lastInsertRowid);
  return { db, ana };
}

test("parseRupiah: titik ribuan, awalan Rp, tolak desimal dan teks", () => {
  assert.equal(parseRupiah("18.420"), 18420);
  assert.equal(parseRupiah(" Rp 500.000 "), 500000);
  assert.equal(parseRupiah("rp.25000"), 25000);
  for (const bad of ["", "abc", "12,5", "-100", "1e3", null, 18420]) assert.ok(Number.isNaN(parseRupiah(bad)), String(bad));
});

test("rp: dibulatkan, gaya Indonesia, biaya kecil tidak tampak nol", () => {
  assert.equal(rp(1.32, 18420), "Rp 24.314");
  assert.equal(rp(0, 18420), "Rp 0");
  assert.equal(rp(0.00001, 18420), "< Rp 1");
});

test("kurs: bawaan, simpan, batas, nilai rusak jatuh ke bawaan", () => {
  const { db, ana } = seed();
  assert.equal(getKurs(db), DEFAULT_KURS);
  assert.deepEqual(setKurs(db, "16.500", ana), { ok: true });
  assert.equal(getKurs(db), 16500);
  for (const bad of ["999", "100.001", "abc", "", null]) assert.equal(setKurs(db, bad, ana).ok, false, String(bad));
  assert.equal(getKurs(db), 16500);
  db.prepare("UPDATE settings SET value='rusak'").run();
  assert.equal(getKurs(db), DEFAULT_KURS);
});

test("pagu dalam Rupiah: tersimpan USD dan tampil kembali sama", () => {
  const { db, ana } = seed();
  const usd = rupiahToUsdInput("Rp 500.000", 18420);
  assert.ok(usd);
  assert.deepEqual(setBudget(db, usd, ana), { ok: true });
  assert.equal(Math.round(getBudget(db) * 18420), 500000);
  assert.equal(rupiahToUsdInput("0", 18420), null);
  assert.equal(rupiahToUsdInput("abc", 18420), null);
});
