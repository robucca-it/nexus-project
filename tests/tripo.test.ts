import { test } from "node:test";
import assert from "./assertId.ts";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { createTripoProvider, tripoConfigFromEnv, TRIPO_IMAGE_TO_3D, TRIPO_TEXT_TO_3D, TRIPO_VARIANTS } from "../lib/tripo.ts";
import { createMediaRouter, MediaError, MediaRetry, type MediaProvider } from "../lib/mediaProvider.ts";
import { createJob, syncJob, mediaModel, inputFor, sniffMedia, listJobs, mediaUsage, imageOn, modelOn, availableModels, canRetrySave, retrySave } from "../lib/media.ts";
import { downloadToFile } from "../lib/mediaFetch.ts";
import { openDb, createProject } from "../lib/db.ts";
import type { ObjectStore } from "../lib/storage.ts";

/** GLB terkecil yang sah: header 12 byte + potongan JSON. */
function glb(): Uint8Array<ArrayBuffer> {
  const json = new TextEncoder().encode('{"asset":{"version":"2.0"}}  ');
  const total = 12 + 8 + json.length;
  const b = new Uint8Array(total);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, json.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  b.set(json, 20);
  return b;
}
const GLB = glb();

type Seen = { url: string; method: string; auth: string | null; body: unknown };

/** Tripo tiruan: `routes` memetakan "METHOD path" (relatif ke API) atau "METHOD url" ke jawaban. */
function fake(routes: Record<string, () => Response>) {
  const seen: Seen[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("authorization");
    seen.push({ url, method, auth, body: init?.body ? JSON.parse(String(init.body)) : null });
    const path = url.replace("https://openapi.tripo3d.ai/v3", "");
    const h = routes[`${method} ${path}`] ?? routes[`${method} ${url}`];
    return h ? h() : new Response("{}", { status: 404 });
  }) as typeof fetch;
  const tp = createTripoProvider(tripoConfigFromEnv({ TRIPO_API_KEY: "tsk_rahasia" })!, fetchFn);
  return { tp, seen };
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const ok = (data: unknown) => json({ code: 0, data });

test("tripo: konfigurasi dari env", () => {
  assert.equal(tripoConfigFromEnv({}), null);
  assert.equal(tripoConfigFromEnv({ TRIPO_API_KEY: "  " }), null);
  assert.equal(tripoConfigFromEnv({ TRIPO_API_KEY: "a b" }), null, "spasi di tengah ditolak");
  assert.equal(tripoConfigFromEnv({ TRIPO_API_KEY: "a\u200bb" }), null, "karakter tak terlihat ditolak");
  assert.deepEqual(tripoConfigFromEnv({ TRIPO_API_KEY: " tsk_1 \n" }), { auth: "Bearer tsk_1", api: "https://openapi.tripo3d.ai/v3" });
  assert.deepEqual(tripoConfigFromEnv({ TRIPO_API_KEY: "k", TRIPO_TEST_ORIGIN: "http://127.0.0.1:3399/tripo/" }), { auth: "Bearer k", api: "http://127.0.0.1:3399/tripo" });
});

test("tripo: harga tetap per model, tanpa panggil API; model lain ditolak", async () => {
  const { tp, seen } = fake({});
  const h31 = inputFor(mediaModel("tripo-i23d")!, "x", {}, "https://b/x.png") as Record<string, unknown>;
  assert.equal(await tp.estimate(TRIPO_IMAGE_TO_3D, h31), 0.3, "bawaan H3.1");
  await assert.rejects(tp.estimate(TRIPO_IMAGE_TO_3D, {}), MediaError, "badan tanpa model tidak ditebak harganya");
  await assert.rejects(tp.estimate(TRIPO_IMAGE_TO_3D, { ...h31, model: "v3.0-20250812" }), MediaError, "legacy tidak ditawarkan");
  await assert.rejects(tp.estimate(TRIPO_IMAGE_TO_3D, { ...h31, texture_quality: "extreme" }), MediaError, "tekstur lain tidak dihargai");
  assert.equal(tp.has(TRIPO_IMAGE_TO_3D), true);
  assert.equal(tp.has("gemini-nano-banana-3"), false);
  await assert.rejects(tp.estimate("bytedance/seedance-2.5/text-to-video", {}), MediaError);
  await assert.rejects(tp.submit("bytedance/seedance-2.5/text-to-video", {}), MediaError);
  assert.deepEqual(seen, []);
});

test("tripo: kirim, status, hasil, unduh GLB tanpa kunci ke CDN", async () => {
  let status = "queued";
  const { tp, seen } = fake({
    "POST /generation/image-to-model": ok({ task_id: "t-1_A" }),
    "GET /tasks/t-1_A": () => ok({ status, progress: 50, output: status === "success" ? { model_url: "https://cdn.tripo.test/m.glb" } : {} })(),
    "GET https://cdn.tripo.test/m.glb": () => new Response(GLB, { headers: { "content-type": "application/octet-stream" } }),
  });
  const input = inputFor(mediaModel("tripo-i23d")!, "Model 3D dari fasad.png", {}, "https://bucket.test/fasad.png");
  assert.deepEqual(input, { input: "https://bucket.test/fasad.png", model: "v3.1-20260211", texture: true, pbr: true, texture_quality: "standard" });
  const s = await tp.submit(TRIPO_IMAGE_TO_3D, input);
  assert.deepEqual(s, { requestId: "t-1_A", statusUrl: "tripo:t-1_A", responseUrl: "tripo:t-1_A", cancelUrl: "tripo:t-1_A" });
  assert.deepEqual(seen[0], { url: "https://openapi.tripo3d.ai/v3/generation/image-to-model", method: "POST", auth: "Bearer tsk_rahasia", body: input });
  assert.deepEqual(await tp.status(s.statusUrl), { state: "queued" });
  status = "running";
  assert.deepEqual(await tp.status(s.statusUrl), { state: "running" });
  await assert.rejects(tp.result(s.responseUrl, "model"), MediaRetry, "belum selesai = tunggu");
  status = "unknown";
  assert.deepEqual(await tp.status(s.statusUrl), { state: "running" }, "status tak dikenal = tunggu");
  status = "success";
  assert.deepEqual(await tp.status(s.statusUrl), { state: "done" });
  const url = await tp.result(s.responseUrl, "model");
  assert.equal(url, "https://cdn.tripo.test/m.glb");
  const got = await tp.download(url, 10_000);
  assert.deepEqual([...got.bytes], [...GLB]);
  assert.equal(seen.at(-1)!.auth, null, "kunci tidak ikut ke CDN");
  assert.ok(seen.filter((x) => x.url.startsWith("https://openapi.tripo3d.ai")).every((x) => x.auth === "Bearer tsk_rahasia"));
  await assert.rejects(tp.download(url, 10), /terlalu besar/);
  await assert.rejects(tp.download("http://plain.test/m.glb", 10_000), /tidak valid/);
  await assert.rejects(tp.status("tripo:../../account"), MediaError, "task_id disaring");
  await assert.rejects(tp.status("hf:abc"), MediaError);
  assert.equal(await tp.cancel("tripo:t-1_A"), false, "Tripo tidak punya pembatalan");
});

test("tripo: gagal, batal, kedaluwarsa, dan selesai tanpa URL tidak dianggap sukses", async () => {
  let data: unknown = { status: "failed", error_message: "no object\nfound" };
  const { tp } = fake({ "GET /tasks/r1": () => ok(data)() });
  const f = (await tp.status("tripo:r1")) as { state: string; error: string };
  assert.equal(f.state, "failed");
  assert.match(f.error, /no object found.*Tidak dikenai biaya/);
  data = { status: "banned" };
  assert.equal((await tp.status("tripo:r1")).state, "failed");
  data = { status: "cancelled" };
  assert.match((await tp.status("tripo:r1") as { error: string }).error, /dibatalkan/);
  data = { status: "success", output: {} };
  await assert.rejects(tp.result("tripo:r1", "model"), /alamat model/);
  data = { status: "success", output: { model_url: "http://plain.test/m.glb" } };
  await assert.rejects(tp.result("tripo:r1", "model"), /alamat model/, "hanya https");
  data = { status: "success", files_expired: true, output: { model_url: "https://cdn.tripo.test/m.glb" } };
  await assert.rejects(tp.result("tripo:r1", "model"), /kedaluwarsa/);
  data = { status: "success", output: { pbr_model: "https://cdn.tripo.test/p.glb" } };
  assert.equal(await tp.result("tripo:r1", "model"), "https://cdn.tripo.test/p.glb");
});

test("tripo: galat kirim dan status dipetakan jelas", async () => {
  const cases: [number, unknown, RegExp, typeof MediaError | typeof MediaRetry][] = [
    [401, { code: 1002, message: "bad key" }, /Kunci API Tripo ditolak/, MediaError],
    [403, { code: 2010, message: "insufficient" }, /Saldo API Tripo/, MediaError],
    [400, { code: 2008, message: "policy" }, /moderasi/, MediaError],
    [400, { code: 2003, message: "image\nempty" }, /\(400\/2003\): image empty/, MediaError],
    [200, { code: 1004, message: "odd" }, /1004/, MediaError],
    [429, { code: 2000 }, /sibuk/, MediaRetry],
    [503, { code: 1008 }, /sibuk/, MediaRetry],
  ];
  for (const [status, b, re, cls] of cases) {
    const { tp } = fake({ "POST /generation/image-to-model": json(b, status) });
    await assert.rejects(tp.submit(TRIPO_IMAGE_TO_3D, { input: "https://x" }), (e: Error) => e instanceof cls && re.test(e.message), `${status} ${JSON.stringify(b)}`);
  }
  const { tp: noId } = fake({ "POST /generation/image-to-model": ok({ task_id: "../x" }) });
  await assert.rejects(noId.submit(TRIPO_IMAGE_TO_3D, {}), /nomor tugas/);
  const { tp } = fake({ "GET /tasks/r2": json({}, 500), "GET /tasks/r3": json({ code: 2001 }, 404), "GET /tasks/r4": json({ code: 1 }, 200) });
  await assert.rejects(tp.status("tripo:r2"), MediaRetry, "gangguan status tidak menggagalkan job");
  await assert.rejects(tp.status("tripo:r3"), MediaError);
  await assert.rejects(tp.status("tripo:r4"), MediaRetry);
  const down = createTripoProvider(tripoConfigFromEnv({ TRIPO_API_KEY: "k" })!, (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch);
  await assert.rejects(down.submit(TRIPO_IMAGE_TO_3D, {}), MediaRetry);
});

test("router: job tripo ke Tripo, unduhan lewat penyedia yang memberi alamat", async () => {
  const calls: string[] = [];
  const mk = (name: string, ends: string[], prefix: string): MediaProvider => ({
    has: (e) => ends.includes(e),
    async estimate() { calls.push(`${name} estimate`); return 0.3; },
    async submit() { calls.push(`${name} submit`); return { requestId: "x", statusUrl: `${prefix}x`, responseUrl: `${prefix}x`, cancelUrl: `${prefix}x` }; },
    async status() { calls.push(`${name} status`); return { state: "done" }; },
    async result() { calls.push(`${name} result`); return `https://cdn/${name}`; },
    async cancel() { calls.push(`${name} cancel`); return false; },
    async download() { calls.push(`${name} download`); return { bytes: GLB, mime: "" }; },
  });
  const h = mk("hf", ["bytedance/seedance-2.5/text-to-video"], "hf:");
  const t = mk("tripo", [TRIPO_IMAGE_TO_3D], "tripo:");
  const r = createMediaRouter(null, h, t);
  await r.submit(TRIPO_IMAGE_TO_3D, {});
  await r.status("tripo:x");
  const url = await r.result("tripo:x", "model");
  await r.download(url, 10);
  await r.cancel("tripo:x");
  assert.deepEqual(calls, ["tripo submit", "tripo status", "tripo result", "tripo download", "tripo cancel"]);

  const noTripo = createMediaRouter(null, h);
  assert.equal(noTripo.has(TRIPO_IMAGE_TO_3D), false);
  assert.deepEqual(await noTripo.status("tripo:9"), { state: "failed", error: "Kunci penyedia untuk permintaan ini sudah dilepas." });

  // Kunci Tripo saja: halaman Model 3D aktif, tapi Generate/Moodboard/Alur konten tidak.
  const onlyTripo = createMediaRouter(null, null, t);
  assert.equal(modelOn(onlyTripo), true);
  assert.equal(imageOn(onlyTripo), false);
  assert.deepEqual(availableModels(onlyTripo).map((m) => m.key), ["tripo-i23d"]);
  assert.equal(modelOn(h), false);
});

test("sniffMedia: GLB versi 2 dikenali, versi lain tidak", () => {
  assert.deepEqual(sniffMedia(GLB), { mime: "model/gltf-binary", ext: "glb" });
  const v1 = GLB.slice();
  v1[4] = 1;
  assert.equal(sniffMedia(v1), null);
});

test("tripo: lewat lib/media, GLB tersimpan sebagai berkas proyek dan tidak muncul di Generate", async () => {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const src = Number(db.prepare("INSERT INTO files (project_id, name, mime, size_bytes, object_key, status) VALUES (?, 'fasad.png', 'image/png', 10, 'projects/1/src', 'ready')").run(p).lastInsertRowid);
  const objects = new Map<string, Uint8Array>();
  const puts: string[] = [];
  const store = {
    presignGet: async (k: string) => `https://bucket.test/${k}`,
    put: async (k: string, b: Uint8Array) => { puts.push("put"); objects.set(k, b); },
    putFile: async (k: string, path: string, size: number) => { puts.push("putFile"); assert.equal(statSync(path).size, size); objects.set(k, new Uint8Array(readFileSync(path))); },
  } as unknown as ObjectStore;
  let status = "running";
  const { tp, seen } = fake({
    "POST /generation/image-to-model": ok({ task_id: "m1" }),
    "GET /tasks/m1": () => ok({ status, output: { model_url: "https://cdn.tripo.test/m1.glb" } })(),
    "GET https://cdn.tripo.test/m1.glb": () => new Response(GLB),
  });
  const router = createMediaRouter(null, null, tp);
  assert.deepEqual(await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-i23d", prompt: "Model 3D dari fasad.png" }), { ok: false, error: "Pilih gambar acuan terlebih dahulu (JPG, PNG, atau WebP)." });
  const r = await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-i23d", prompt: "Model 3D dari fasad.png", sourceFileId: src });
  assert.ok(r.ok && r.estUsd === 0.3, JSON.stringify(r));
  assert.equal((seen[0].body as { input: string }).input, "https://bucket.test/projects/1/src");
  const id = (r as { id: number }).id;
  db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
  await syncJob(db, store, router, id);
  assert.equal(db.prepare("SELECT status FROM media_jobs WHERE id=?").pluck().get(id), "running");
  status = "success";
  db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
  await syncJob(db, store, router, id);
  const j = db.prepare("SELECT j.status, j.kind, f.mime, f.name FROM media_jobs j JOIN files f ON f.id=j.file_id WHERE j.id=?").get(id);
  assert.deepEqual({ ...(j as object) }, { status: "done", kind: "model", mime: "model/gltf-binary", name: `AI model 3D ${id}.glb` });
  assert.equal(objects.size, 1);
  assert.deepEqual(puts, ["putFile"], "model dialirkan lewat berkas, tidak lewat memori");
  assert.deepEqual([...objects.values()][0], GLB);
  assert.deepEqual(readdirSync(tmpdir()).filter((f) => f.startsWith(`narta-media-${id}-`)), [], "berkas sementara dihapus");
  assert.equal(listJobs(db, p).length, 0, "halaman Generate hanya gambar dan video");
  assert.equal(listJobs(db, p, 40, ["model"]).length, 1);
  const u = mediaUsage(db);
  assert.equal(u.models, 1);
  assert.equal(u.spentUsd, 0.3);
});

test("migrasi: kolom kind lama dilebarkan tanpa kehilangan baris maupun indeks", () => {
  const dir = mkdtempSync(join(tmpdir(), "narta-kind-"));
  const file = join(dir, "t.db");
  try {
    // DB baru, lalu turunkan CHECK ke bentuk lama seperti DB produksi sebelum fitur ini.
    let db = openDb(file);
    const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
    const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
    const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
    db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, board, request) VALUES (?,?,'image','nb3','kafe',0.05,1,'arahan')").run(p, user);
    db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd) VALUES (?,?,'video','hsd25-t2v','kafe',1.32)").run(p, user);
    db.prepare("INSERT INTO media_spend_carry (month, kind, jobs, est_usd) VALUES ('2026-12','video',2,2.64)").run();
    db.close();
    const raw = new Database(file);
    raw.pragma("foreign_keys = OFF");
    for (const t of ["media_jobs", "media_spend_carry"]) {
      const sql = raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").pluck().get(t) as string;
      const idx = raw.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND tbl_name=? AND sql IS NOT NULL").pluck().all(t) as string[];
      raw.exec(sql.replace("CHECK (kind IN ('image','video','model'))", "CHECK (kind IN ('image','video'))").replace(t, `${t}_old`));
      raw.exec(`INSERT INTO ${t}_old SELECT * FROM ${t}; DROP TABLE ${t}; ALTER TABLE ${t}_old RENAME TO ${t};`);
      for (const ix of idx) raw.exec(ix);
    }
    raw.close();
    const old = new Database(file);
    assert.throws(() => old.prepare("INSERT INTO media_spend_carry (month, kind, jobs, est_usd) VALUES ('2026-11','model',1,0.3)").run(), /CHECK/, "skema lama menolak 'model'");
    old.close();

    db = openDb(file);
    const rows = db.prepare("SELECT kind, model, board, request FROM media_jobs ORDER BY id").all();
    assert.deepEqual(rows.map((r) => ({ ...(r as object) })), [
      { kind: "image", model: "nb3", board: 1, request: "arahan" },
      { kind: "video", model: "hsd25-t2v", board: 0, request: null },
    ]);
    assert.equal(db.prepare("SELECT jobs FROM media_spend_carry WHERE kind='video'").pluck().get(), 2);
    const idx = db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='media_jobs' AND sql IS NOT NULL ORDER BY name").pluck().all();
    assert.deepEqual(idx, ["media_jobs_file_idx", "media_jobs_project_idx", "media_jobs_source_idx", "media_jobs_status_idx"]);
    db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd) VALUES (?,?,'model','tripo-i23d','x',0.3)").run(p, user);
    db.prepare("INSERT INTO media_spend_carry (month, kind, jobs, est_usd) VALUES ('2026-12','model',1,0.3)").run();
    assert.throws(() => db.prepare("INSERT INTO media_spend_carry (month, kind, jobs, est_usd) VALUES ('2026-10','audio',1,0.3)").run(), /CHECK/);
    assert.equal(db.pragma("foreign_keys", { simple: true }), 1, "foreign key menyala lagi");
    // Proyek dihapus: job ikut terhapus (cascade tetap berlaku setelah tabel dibangun ulang).
    db.prepare("DELETE FROM projects WHERE id=?").run(p);
    assert.equal(db.prepare("SELECT COUNT(*) FROM media_jobs").pluck().get(), 0);
    db.close();
    // Buka lagi: tidak dibangun ulang dua kali.
    db = openDb(file);
    assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='media_jobs'").pluck().get() as string, /'model'/);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tripo: model 3D dari teks, batas 1024 karakter, harga US$ 0,20", async () => {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const store = { presignGet: async (k: string) => `https://bucket.test/${k}`, put: async () => {} } as unknown as ObjectStore;
  const { tp, seen } = fake({ "POST /generation/text-to-model": ok({ task_id: "txt1" }) });
  const router = createMediaRouter(null, null, tp);
  assert.deepEqual(await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-t23d", prompt: "a".repeat(1025) }), { ok: false, error: "Deskripsi terlalu panjang (maksimal 1024 karakter)." });
  assert.equal(seen.length, 0);
  const r = await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-t23d", prompt: "  kursi rotan minimalis  " });
  assert.ok(r.ok && r.estUsd === 0.2, JSON.stringify(r));
  assert.deepEqual(seen[0], {
    url: "https://openapi.tripo3d.ai/v3/generation/text-to-model", method: "POST", auth: "Bearer tsk_rahasia",
    body: { prompt: "kursi rotan minimalis", model: "v3.1-20260211", texture: true, pbr: true, texture_quality: "standard" },
  });
  assert.equal(db.prepare("SELECT status_url FROM media_jobs WHERE id=?").pluck().get((r as { id: number }).id), "tripo:txt1");
  assert.deepEqual(availableModels(router).map((m) => m.key), ["tripo-i23d", "tripo-t23d"]);
});

test("tripo: semua pilihan model punya badan dan harga sesuai dry-run CLI", async () => {
  const { tp } = fake({});
  // Kredit dari `tripo make --dry-run` (CLI 0.11.6, 21 Des 2026); P1 dari halaman harga resmi, 31 Des 2026.
  const want: Record<string, [number, number, string, boolean]> = {
    h31: [0.2, 0.3, "v3.1-20260211", false], h31u: [0.4, 0.5, "v3.1-20260211", true],
    h35: [0.4, 0.4, "v3.5-20261108", false], h35u: [0.55, 0.55, "v3.5-20261108", true],
    p2: [1.1, 1.1, "P2-20260801", false], p1: [0.4, 0.5, "P1-20260311", false],
  };
  assert.deepEqual(TRIPO_VARIANTS.map((v) => v.key), Object.keys(want));
  for (const [key, [text, image, model, detailed]] of Object.entries(want)) {
    const ti = inputFor(mediaModel("tripo-t23d")!, "kursi", { variant: key }, null) as Record<string, unknown>;
    const ii = inputFor(mediaModel("tripo-i23d")!, "x", { variant: key }, "https://b/x.png") as Record<string, unknown>;
    assert.deepEqual(ti, { prompt: "kursi", model, texture: true, pbr: true, texture_quality: "standard", ...(detailed ? { geometry_quality: "detailed" } : {}) }, key);
    assert.equal(ii.input, "https://b/x.png");
    assert.equal(ii.prompt, undefined);
    assert.equal(await tp.estimate(TRIPO_TEXT_TO_3D, ti), text, `${key} teks`);
    assert.equal(await tp.estimate(TRIPO_IMAGE_TO_3D, ii), image, `${key} gambar`);
  }
});

test("tripo: pilihan model tersimpan di job, yang tidak dikenal ditolak sebelum kirim", async () => {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const store = { presignGet: async (k: string) => `https://bucket.test/${k}` } as unknown as ObjectStore;
  const { tp, seen } = fake({ "POST /generation/text-to-model": ok({ task_id: "t9" }) });
  const router = createMediaRouter(null, null, tp);
  assert.deepEqual(await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-t23d", prompt: "kursi rotan", variant: "h30" }), { ok: false, error: "Pilih model yang tersedia." });
  assert.equal(seen.length, 0);
  const r = await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-t23d", prompt: "kursi rotan", variant: "h35u" });
  assert.ok(r.ok && r.estUsd === 0.55, JSON.stringify(r));
  assert.equal((seen[0].body as { model: string }).model, "v3.5-20261108");
  assert.equal((seen[0].body as { geometry_quality: string }).geometry_quality, "detailed");
  assert.equal(JSON.parse(db.prepare("SELECT params FROM media_jobs ORDER BY id DESC").pluck().get() as string).variant, "h35u");
  const d = await createJob(db, store, router, { projectId: p, userId: user, model: "tripo-t23d", prompt: "kursi rotan" });
  assert.ok(d.ok && d.estUsd === 0.2, "tanpa pilihan = H3.1");
});

test("downloadToFile: dialirkan ke disk, batas ukuran dicek sambil jalan, sisa dihapus", async () => {
  const dir = mkdtempSync(join(tmpdir(), "narta-dl-"));
  try {
    const big = new Uint8Array(300_000).fill(7);
    const chunked = () => new Response(new ReadableStream({ start(c) { for (let i = 0; i < 3; i++) c.enqueue(big.subarray(i * 100_000, (i + 1) * 100_000)); c.close(); } }));
    const f = (async () => chunked()) as typeof fetch;
    const ok1 = join(dir, "a.glb");
    assert.deepEqual(await downloadToFile(f, "https://cdn.test/a.glb", 300_000, "Tripo", ok1), { size: 300_000 });
    assert.equal(statSync(ok1).size, 300_000);
    const tooBig = join(dir, "b.glb");
    await assert.rejects(downloadToFile(f, "https://cdn.test/b.glb", 250_000, "Tripo", tooBig), (e: Error) => e instanceof MediaError && /terlalu besar/.test(e.message));
    assert.equal(existsSync(tooBig), false, "tanpa Content-Length: dihentikan di tengah dan dihapus");
    const declared = (async () => new Response(big, { headers: { "content-length": String(big.length) } })) as typeof fetch;
    await assert.rejects(downloadToFile(declared, "https://cdn.test/c.glb", 10, "Tripo", join(dir, "c.glb")), /terlalu besar/);
    await assert.rejects(downloadToFile(f, "http://cdn.test/d.glb", 10, "Tripo", join(dir, "d.glb")), /tidak valid/);
    await assert.rejects(downloadToFile(f, "https://cdn.test/a.glb", 300_000, "Tripo", ok1), MediaRetry, "tidak menimpa berkas yang ada");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("tripo: hasil yang gagal disimpan bisa diambil lagi tanpa generate ulang", async () => {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const job = (error: string, url = "tripo:m9", age = "-1 hours") => Number(db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, status, error, request_id, status_url, response_url, created_at) VALUES (?,?,'model','tripo-t23d','kursi',0.55,'failed',?,'m9',?,?,datetime('now',?))").run(p, user, error, url, url, age).lastInsertRowid);
  const big = job("Berkas hasil terlalu besar untuk disimpan.", "tripo:m9", "-3 days");
  assert.equal(canRetrySave(db, big), true);
  // Biaya dihitung di bulan job dibuat (bisa bulan lalu bila tes jalan di awal bulan).
  const month = db.prepare("SELECT strftime('%Y-%m', created_at, '+7 hours') FROM media_jobs WHERE id=?").pluck().get(big) as string;
  assert.equal(canRetrySave(db, job("Konten ditolak moderasi.")), false, "gagal di Tripo: tidak ada hasil");
  assert.equal(canRetrySave(db, job("Berkas hasil terlalu besar untuk disimpan.", "tripo:m9", "-7 days")), false, "hasil Tripo sudah kedaluwarsa");
  assert.equal(canRetrySave(db, job("Berkas hasil terlalu besar untuk disimpan.", "hf:x")), false, "hanya Tripo");
  assert.equal(mediaUsage(db, month).spentUsd, 0);
  assert.deepEqual(retrySave(db, big, p + 1, user), { ok: false, error: "Hasil ini sudah tidak dapat diambil." }, "proyek lain");
  assert.deepEqual(retrySave(db, big, p, user), { ok: true });
  assert.equal(mediaUsage(db, month).spentUsd, 0.55, "biaya dicatat lagi");
  assert.equal(retrySave(db, big, p, user).ok, false, "tidak bisa dua kali");

  const objects = new Map<string, Uint8Array>();
  const store = { putFile: async (k: string, path: string) => void objects.set(k, new Uint8Array(readFileSync(path))) } as unknown as ObjectStore;
  const { tp, seen } = fake({
    "GET /tasks/m9": ok({ status: "success", output: { model_url: "https://cdn.tripo.test/m9.glb" } }),
    "GET https://cdn.tripo.test/m9.glb": () => new Response(GLB),
  });
  await syncJob(db, store, createMediaRouter(null, null, tp), big);
  // Dibuat 3 hari lalu, tapi tidak dianggap macet karena batas sehari dihitung dari pengambilan ulang.
  assert.deepEqual({ ...(db.prepare("SELECT status, error FROM media_jobs WHERE id=?").get(big) as object) }, { status: "done", error: null });
  assert.equal(objects.size, 1);
  assert.equal(seen.filter((x) => x.method === "POST").length, 0, "tidak ada task baru di Tripo");
});
