import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { FEATURES, divisionFor, featureHref, featureLink, featuresFor, findFeature, sidebarFeatures } from "../lib/features.ts";

test("fitur per divisi: WP Build dan Studio Narta, yang bersama muncul di keduanya", () => {
  assert.deepEqual(featuresFor("WPB").map((f) => f.slug), ["moodboard", "model", "tur", "anggaran", "generate"]);
  assert.deepEqual(featuresFor("NRT").map((f) => f.slug), ["konten", "generate"]);
  assert.equal(findFeature("NRT", "moodboard"), undefined, "fitur WP Build tidak bisa dibuka lewat divisi lain");
  assert.equal(findFeature("WPB", "konten"), undefined);
  assert.equal(findFeature("WPB", "presentasi"), undefined, "presentasi tidak ada di menu");
  assert.equal(findFeature("WPB", "gambar"), undefined, "review gambar tidak ada di menu");
});

test("fitur: alamat per proyek ada rutenya; alur konten dibuka di bulan berjalan", () => {
  for (const f of FEATURES) assert.ok(existsSync(`app/projects/[id]/${f.slug}/page.tsx`), `rute ${f.slug} ada`);
  assert.equal(featureHref(7, findFeature("NRT", "konten")!, "2026-12"), "/projects/7/konten?m=2026-12");
  assert.equal(featureHref(7, findFeature("WPB", "tur")!, "2026-12"), "/projects/7/tur");
});

test("sidebar: satu menu fitur; admin melihat semua, staf hanya divisinya, fitur bersama tidak dobel", () => {
  const menu = (allowed: ("WPB" | "NRT")[]) => sidebarFeatures(allowed).map((s) => s.href);
  assert.deepEqual(menu(["NRT", "WPB"]), [
    "/fitur/WPB/moodboard", "/fitur/WPB/model", "/fitur/WPB/tur", "/fitur/WPB/anggaran", "/fitur/NRT/konten", "/fitur/semua/generate",
  ]);
  assert.deepEqual(menu(["WPB"]), ["/fitur/WPB/moodboard", "/fitur/WPB/model", "/fitur/WPB/tur", "/fitur/WPB/anggaran", "/fitur/WPB/generate"]);
  assert.deepEqual(menu(["NRT"]), ["/fitur/NRT/konten", "/fitur/NRT/generate"]);
});

test("fitur bersama untuk admin dibuka di divisi terakhir dipakai", () => {
  assert.equal(divisionFor("generate", ["NRT", "WPB"], "WPB"), "WPB");
  assert.equal(divisionFor("generate", ["NRT", "WPB"], undefined), "NRT");
  assert.equal(divisionFor("generate", ["NRT", "WPB"], "XYZ"), "NRT");
  assert.equal(divisionFor("generate", ["WPB"], "NRT"), "WPB", "staf tidak bisa dialihkan ke divisi lain lewat cookie");
  assert.equal(divisionFor("moodboard", ["NRT"], "WPB"), undefined);
});

test("menu fitur di halaman proyek membuka fitur untuk proyek itu", () => {
  assert.equal(featureLink("/fitur/NRT/konten", "/projects/12"), "/fitur/NRT/konten?p=12");
  assert.equal(featureLink("/fitur/semua/generate", "/projects/12/konten"), "/fitur/semua/generate?p=12");
  assert.equal(featureLink("/fitur/NRT/konten", "/projects"), "/fitur/NRT/konten");
  assert.equal(featureLink("/fitur/NRT/konten", "/brands/12"), "/fitur/NRT/konten");
  assert.equal(featureLink("/kalender", "/projects/12"), "/kalender");
});
