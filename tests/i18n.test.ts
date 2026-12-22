import test from "node:test";
import assert from "node:assert/strict";
import { LANGS as LANG_NAMES, type Lang, m, makeT, parseLang, pick, pickDeep } from "../lib/i18n.ts";
import { AGENCIES, CONTENT_STATUSES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES } from "../lib/config.ts";
import { BRAND_CATEGORIES, entryTitle } from "../lib/brands.ts";

const LANGS = Object.keys(LANG_NAMES) as Lang[];
// Karakter pembingkai teks dua bahasa.
const MARK = /[\u001d-\u001f]/;

test("teks dua bahasa dipilih sesuai bahasa; teks biasa tidak berubah", () => {
  assert.equal(pick(m("Simpan", "Save"), "id"), "Simpan");
  assert.equal(pick(m("Simpan", "Save"), "en"), "Save");
  assert.equal(pick("Kopi Senja", "en"), "Kopi Senja");
});

test("teks bersarang, digabung, dan terpotong tetap terbaca tanpa sisa pembingkai", () => {
  const nested = m(`Status ${m("Selesai", "Completed")} disimpan`, `Status ${m("Selesai", "Completed")} saved`);
  assert.equal(pick(nested, "id"), "Status Selesai disimpan");
  assert.equal(pick(nested, "en"), "Status Completed saved");
  const joined = ["Kopi", m("tugas", "tasks"), m("berkas", "files")].join(", ");
  assert.equal(pick(joined, "en"), "Kopi, tasks, files");
  const long = m("Biaya permintaan ini melebihi batas", "This request exceeds the budget");
  for (let n = 0; n <= long.length; n++) for (const l of LANGS) assert.doesNotMatch(pick(long.slice(0, n), l), MARK);
});

test("t(): dua argumen atau teks tersimpan, tanggal ikut bahasa", () => {
  const id = makeT("id");
  const en = makeT("en");
  assert.deepEqual([id("Hapus", "Delete"), en("Hapus", "Delete"), en(m("Hapus", "Delete"))], ["Hapus", "Delete", "Delete"]);
  assert.deepEqual([id.month("2026-12"), en.month("2026-12")], ["Desember 2026", "December 2026"]);
});

test("cookie bahasa yang tidak dikenal kembali ke bahasa Indonesia", () => {
  for (const bad of [undefined, "", "fr", "EN; x"]) assert.equal(parseLang(bad), "id");
  assert.equal(parseLang("en"), "en");
});

test("pickDeep membersihkan isi permintaan AI, objek dan larik", () => {
  const out = pickDeep({ system: [{ type: "text", text: `Status: ${m("Selesai", "Completed")}` }], n: 1, x: null }, "id");
  assert.deepEqual(out, { system: [{ type: "text", text: "Status: Selesai" }], n: 1, x: null });
});

test("semua label status punya teks di kedua bahasa", () => {
  for (const labels of [AGENCIES, PROJECT_KINDS, PROJECT_STATUSES, TASK_STATUSES, CONTENT_STATUSES]) {
    for (const v of Object.values(labels)) for (const l of LANGS) {
      assert.ok(pick(v, l).trim());
      assert.doesNotMatch(pick(v, l), MARK);
    }
  }
});

test("judul bawaan kartu brand ikut bahasa; judul buatan tim tidak diubah", () => {
  const [key, { label }] = Object.entries(BRAND_CATEGORIES)[1];
  const base = pick(label, "id");
  assert.equal(entryTitle(key, base), label);
  assert.equal(pick(entryTitle(key, `${base} 2`), "en"), `${pick(label, "en")} 2`);
  assert.equal(pick(entryTitle("marketing_objectives", "Tujuan marketing"), "id"), "Tujuan pemasaran", "judul bawaan lama ikut istilah baru");
  assert.equal(entryTitle(key, `${base} Robucca`), `${base} Robucca`);
});
