import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { FEATURES, featureHref, featuresFor, findFeature } from "../lib/features.ts";

test("fitur per divisi: WP Build dan Studio Narta, yang bersama muncul di keduanya", () => {
  assert.deepEqual(featuresFor("WPB").map((f) => f.slug), ["moodboard", "model", "tur", "anggaran", "generate", "chat", "asisten"]);
  assert.deepEqual(featuresFor("NRT").map((f) => f.slug), ["konten", "generate", "chat", "asisten"]);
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
