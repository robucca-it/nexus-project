import { test } from "node:test";
import assert from "./assertId.ts";
import sharp from "sharp";
import { createProject, openDb } from "../lib/db.ts";
import { boardRatio, LABEL_MAX, MAX_MATERIALS, materialPrompt, readReference } from "../lib/materialBoard.ts";
import { MAX_PROMPT } from "../lib/media.ts";
import type { ObjectStore } from "../lib/storage.ts";

const roster = { label: "Bata roster", look: "terracotta breeze blocks with an open geometric cut-out pattern" };

test("papan material: contoh material berlabel, bukan gambar ruang", () => {
  const p = materialPrompt({ background: "warm off-white", materials: [roster, { label: "Kayu jati", look: "honey brown teak planks" }] }, false)!;
  assert.match(p, /collage of 2 material samples on a plain warm off-white background/);
  assert.match(p, /1\. "BATA ROSTER": terracotta breeze blocks with an open geometric cut-out pattern\n2\. "KAYU JATI": honey/);
  assert.match(p, /No room, building, facade/);
  assert.doesNotMatch(p, /attached picture/);
  assert.match(materialPrompt({ background: "", materials: [roster] }, true)!, /1 material sample on a plain warm off-white background[\s\S]*attached picture is only a reference/);
});

test("papan material: label ganda, kosong, dan tanda kutip dibersihkan; tanpa material ditolak", () => {
  const p = materialPrompt({ background: "cream", materials: [roster, { label: " bata  ROSTER ", look: "duplicate" }, { label: 'Kain "linen"', look: 'coarse\n"cream" weave' }, { label: "Cat", look: " " }] }, false)!;
  assert.match(p, /collage of 2 /);
  assert.match(p, /2\. "KAIN LINEN": coarse cream weave\n/);
  assert.doesNotMatch(p, /duplicate|"CAT"/);
  assert.equal(materialPrompt({ background: "cream", materials: [{ label: "", look: "x" }] }, false), null);
});

test("papan material: jawaban terpanjang tetap muat dan aturan label tidak terpotong", () => {
  const materials = Array.from({ length: 12 }, (_, i) => ({ label: `${i} ${"kata ".repeat(20)}`, look: "textured surface ".repeat(40) }));
  for (const reference of [true, false]) {
    const p = materialPrompt({ background: "warm ".repeat(40), materials }, reference)!;
    assert.ok(p.length <= MAX_PROMPT, String(p.length));
    assert.match(p, new RegExp(`collage of ${MAX_MATERIALS} `));
    assert.match(p, /No other text, numbers, logo or watermark\.$/);
    for (const [, label, look] of p.matchAll(/^\d+\. "(.+)": (.+)$/gm)) assert.ok(label.length <= LABEL_MAX && look.length >= 50, `${label}: ${look}`);
  }
});

test("papan material: rasio bawaan potret di semua model, pilihan pengguna menang", () => {
  for (const k of ["nb3", "sdr5", "nb3-edit", "sdr5-edit"]) {
    assert.equal(boardRatio(k, null), "3:4", k);
    assert.equal(boardRatio(k, "16:9"), "16:9", k);
  }
  assert.equal(boardRatio("nb3-edit", "4:5"), "4:5");
  assert.equal(boardRatio("sdr5-edit", "4:5"), "3:4", "Seedream tanpa 4:5");
});

test("papan material: gambar acuan dikecilkan, hanya dari proyek ini", async () => {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const project = (title: string) => createProject(db, { agency: "WPB", clientId: c, title, kind: "proyek", year: 2026 }).id;
  const p1 = project("Vila"), p2 = project("Lain");
  const objects = new Map<string, Uint8Array>([["a", await sharp({ create: { width: 2400, height: 1200, channels: 3, background: "#a43" } }).png().toBuffer()], ["b", new Uint8Array([1, 2, 3])]]);
  const store = { get: async (k: string) => objects.get(k) ?? null } as unknown as ObjectStore;
  const file = (key: string, size = 10) => Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, status) VALUES (?, 'x', ?, 'image/png', ?, 'ready')").run(p1, key, size).lastInsertRowid);
  const a = file("a"), rusak = file("b"), hilang = file("c"), besar = file("d", 41 * 1024 * 1024);
  const r = await readReference(db, store, p1, a);
  assert.ok(r.ok);
  const meta = await sharp(r.file.data).metadata();
  assert.deepEqual([r.file.mime, meta.format, meta.width, meta.height], ["image/jpeg", "jpeg", 1200, 600]);
  assert.equal((await readReference(db, store, p2, a)).ok, false, "proyek lain");
  const log = console.error;
  console.error = () => {};
  try {
    for (const id of [rusak, hilang, besar]) assert.equal((await readReference(db, store, p1, id)).ok, false);
  } finally {
    console.error = log;
  }
});
