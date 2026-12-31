import { test } from "node:test";
import assert from "./assertId.ts";
import { createProject, openDb } from "../lib/db.ts";
import { mediaModel } from "../lib/media.ts";
import { applyContext, autoRatio, HISTORY_LIMIT, historyText, mediaHistory, needsContext } from "../lib/mediaContext.ts";

const LANJUTAN = `tulisan "From Wijoyo's Family" lebih kecil`;

function seed() {
  const db = openDb(":memory:");
  const user = (n: string) => Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', 'NRT', 'staff')").run(n, `${n}@test.id`).lastInsertRowid);
  const hans = user("Hans"), sari = user("Sari");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Internal')").run().lastInsertRowid);
  const project = (title: string) => createProject(db, { agency: "NRT", clientId: c, title, kind: "proyek", year: 2026 }).id;
  const p1 = project("Umum"), p2 = project("Lain");
  let n = 0;
  const file = (projectId = p1, status = "ready", mime = "image/png") => Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status) VALUES (?, 'g', ?, ?, 10, ?, ?)").run(projectId, `projects/${projectId}/${++n}`, mime, hans, status).lastInsertRowid);
  const job = (o: { project?: number; user?: number; kind?: string; prompt?: string; request?: string; status?: string; file?: number | null; source?: number; ratio?: string } = {}) =>
    Number(db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, request, params, status, file_id, source_file_id, est_usd) VALUES (?,?,?,'sdr5',?,?,?,?,?,?,0)")
      .run(o.project ?? p1, o.user ?? hans, o.kind ?? "image", o.prompt ?? "kartu Natal", o.request ?? null, JSON.stringify(o.ratio ? { ratio: o.ratio } : {}), o.status ?? "done", o.file ?? null, o.source ?? null).lastInsertRowid);
  return { db, hans, sari, p1, p2, file, job };
}

test("mediaContext: riwayat hanya dari ruang ini, terlama dulu, dengan status gambarnya", () => {
  const { db, hans, sari, p1, p2, file, job } = seed();
  assert.deepEqual(mediaHistory(db, p1, hans), []);
  job({ project: p2, prompt: "rahasia proyek lain", file: file(p2) });
  const f1 = file();
  const a = job({ file: f1, ratio: "3:4" });
  const b = job({ prompt: "Make the text smaller", request: LANJUTAN, source: f1, status: "running", user: sari });
  job({ kind: "video", prompt: "salju turun", file: file(p1, "ready", "video/mp4") });
  job({ prompt: "gagal dibuat", status: "failed" });
  job({ prompt: "sudah dihapus", file: file(p1, "pending") });
  const h = mediaHistory(db, p1, hans);
  assert.deepEqual(h.map((x) => [x.fileId, x.fromId, x.mine]), [[f1, null, true], [null, a, false], [null, null, true], [null, null, true], [null, null, true]]);
  const text = historyText(h);
  assert.doesNotMatch(text, /rahasia|Sari|Hans/, "tanpa isi proyek lain dan tanpa nama orang");
  assert.match(text, new RegExp(`Nomor ${a} \\(.*gambar, 3:4, pengirim yang sama, gambar siap\\): kartu Natal`));
  assert.match(text, new RegExp(`Nomor ${b} \\(.*mengolah gambar nomor ${a}, anggota tim lain, masih diproses\\): tulisan "From Wijoyo's Family" lebih kecil`), "teks asli pengguna, bukan prompt susunan AI");
  assert.match(text, /video selesai\): salju/);
  assert.match(text, /gagal\): gagal dibuat/);
  assert.match(text, /gambar terhapus\): sudah dihapus/);
  for (let i = 0; i < HISTORY_LIMIT; i++) job({ prompt: "x".repeat(2000) });
  assert.equal(mediaHistory(db, p1, hans).length, HISTORY_LIMIT);
  assert.ok(historyText(mediaHistory(db, p1, hans)).length < HISTORY_LIMIT * 800, "permintaan panjang dipotong");
});

test("mediaContext: Moodboard hanya membaca permintaan gambarnya sendiri", () => {
  const { db, hans, p1, file, job } = seed();
  const f = file();
  const a = job({ prompt: "Tropical villa facade", request: "Fasad villa", file: f });
  db.prepare("UPDATE media_jobs SET board=1 WHERE id=?").run(a);
  job({ prompt: "poster promo dari Pembuatan media", file: file() });
  const h = mediaHistory(db, p1, hans, { board: true });
  assert.deepEqual(h.map((x) => [x.id, x.fileId, x.text, x.sheet]), [[a, f, "Fasad villa", false]]);
  db.prepare("UPDATE media_jobs SET params='{\"ratio\":\"3:4\",\"sheet\":true}' WHERE id=?").run(a);
  assert.equal(mediaHistory(db, p1, hans, { board: true })[0].sheet, true, "papan material dikenali");
  assert.equal(mediaHistory(db, p1, hans).length, 2, "Pembuatan media menampilkan keduanya");
});

test("mediaContext: hanya jenis teks di ruang yang sudah berisi yang dibaca bersama riwayat", () => {
  const { db, hans, p1, file, job } = seed();
  assert.equal(needsContext(mediaModel("sdr5"), []), false, "permintaan pertama dikirim apa adanya");
  job({ file: file() });
  const h = mediaHistory(db, p1, hans);
  for (const k of ["sdr5", "nb3", "hsd25-t2v"]) assert.equal(needsContext(mediaModel(k), h), true, k);
  for (const k of ["sdr5-edit", "nb3-edit", "hsd25-i2v"]) assert.equal(needsContext(mediaModel(k), h), false, `${k}: acuan dipilih pengguna`);
  assert.equal(needsContext(undefined, h), false);
});

test("mediaContext: lanjutan mengubah gambar yang dimaksud, permintaan baru tetap baru", () => {
  const { db, hans, p1, file, job } = seed();
  const f1 = file(), f2 = file();
  const a = job({ file: f1, ratio: "3:4" }), b = job({ file: f2 });
  const run = job({ status: "running" }), gone = job({});
  const h = mediaHistory(db, p1, hans);
  const sdr5 = mediaModel("sdr5")!;
  const edit = { action: "ubah" as const, target: a, prompt: "Make only the line smaller.", ratio: null };

  assert.deepEqual(applyContext(h, sdr5, edit, { text: LANJUTAN, ratio: null }),
    { ok: true, model: "sdr5-edit", prompt: "Make only the line smaller.", ratio: null, sourceFileId: f1, request: LANJUTAN }, "rasio Otomatis mengikuti gambar yang diubah");
  const ok = (r: ReturnType<typeof applyContext>) => { assert.ok(r.ok); return r; };
  assert.equal(ok(applyContext(h, sdr5, { ...edit, target: b }, { text: LANJUTAN, ratio: null })).sourceFileId, f2);
  assert.equal(ok(applyContext(h, sdr5, { ...edit, ratio: "1:1" }, { text: "jadikan persegi", ratio: null })).ratio, "1:1");
  assert.equal(ok(applyContext(h, sdr5, { ...edit, ratio: "1:1" }, { text: "jadikan persegi", ratio: "16:9" })).ratio, "16:9", "pilihan pengguna menang");
  assert.equal(ok(applyContext(h, sdr5, { ...edit, ratio: "4:5" }, { text: "jadikan 4:5", ratio: null })).ratio, null, "Seedream tanpa 4:5");
  assert.deepEqual([ok(applyContext(h, mediaModel("hsd25-t2v")!, edit, { text: "gerakkan", ratio: "16:9" }))].map((r) => [r.model, r.ratio, r.sourceFileId]), [["hsd25-i2v", null, f1]]);

  const fail = (target: number | null) => { const r = applyContext(h, sdr5, { ...edit, target }, { text: LANJUTAN, ratio: null }); return r.ok ? "" : r.error; };
  assert.match(fail(run), /masih diproses/);
  for (const t of [gone, 9999, null]) assert.match(fail(t), /tidak ditemukan/, "tidak diam-diam membuat gambar baru yang ditagih");

  assert.deepEqual(applyContext(h, sdr5, { action: "baru", target: null, prompt: null, ratio: null }, { text: "Logo kedai kopi", ratio: null }),
    { ok: true, model: "sdr5", prompt: "Logo kedai kopi", ratio: "16:9", sourceFileId: null, request: null }, "teks asli dikirim apa adanya");
  assert.deepEqual(applyContext(h, sdr5, { action: "baru", target: a, prompt: "A full description", ratio: "9:16" }, { text: "ulangi, potret", ratio: null }),
    { ok: true, model: "sdr5", prompt: "A full description", ratio: "9:16", sourceFileId: null, request: "ulangi, potret" });
  assert.equal(ok(applyContext(h, sdr5, { action: "baru", target: null, prompt: null, ratio: "4:5" }, { text: "poster 4:5", ratio: null })).ratio, "16:9");
  assert.equal(autoRatio(mediaModel("sdr5-edit"), null), null);
});
