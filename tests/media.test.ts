import { historyText, mediaHistory } from "../lib/mediaContext.ts";
import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import {
  cancelJob, createJob, DEFAULT_MEDIA_BUDGET_USD, inputFor, listJobs, MAX_ACTIVE_PER_USER, MAX_JOB_USD, MEDIA_MODELS, mediaModel, OFFERED_MODELS, mediaUsage, setMediaBudget,
  sniffMedia, sourceImages, syncJob, syncJobs, sourcePair, availableModels, defaultModel, fitRatio, videoOn,
} from "../lib/media.ts";
import { createGeminiProvider, geminiConfigFromEnv, MediaError, MediaRetry, type MediaProvider, type RemoteState } from "../lib/mediaProvider.ts";
import type { ObjectStore } from "../lib/storage.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3, 4]);
const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 1, 2, 3, 4]);

function fakeStore() {
  const objects = new Map<string, Uint8Array>();
  let failPut = 0;
  const store = {
    presignGet: async (key: string, sec?: number) => `https://bucket.test/${key}?exp=${sec ?? 300}`,
    put: async (key: string, body: Uint8Array) => {
      if (failPut > 0) { failPut--; throw new Error("storage putus"); }
      objects.set(key, body);
    },
  } as unknown as ObjectStore;
  return { store, objects, failPuts: (n: number) => { failPut = n; } };
}

function fakeProvider(o: { price?: number } = {}) {
  const calls: string[] = [];
  const inputs: Record<string, unknown>[] = [];
  const s = { price: o.price ?? 0.08, state: { state: "queued" } as RemoteState, body: PNG, cancel: true, n: 0, submitErr: null as Error | null, statusErr: null as Error | null, downloadErr: null as Error | null, estimateErr: null as Error | null };
  const provider: MediaProvider = {
    has: () => true,
    async estimate(_e, input) { calls.push("estimate"); inputs.push(input); if (s.estimateErr) throw s.estimateErr; return s.price; },
    async submit(endpoint) { calls.push(`submit ${endpoint}`); if (s.submitErr) throw s.submitErr; s.n++; return { requestId: `r${s.n}`, statusUrl: `q/r${s.n}/status`, responseUrl: `q/r${s.n}`, cancelUrl: `q/r${s.n}/cancel` }; },
    async status() { calls.push("status"); if (s.statusErr) throw s.statusErr; return s.state; },
    async result(url) { calls.push("result"); return url; },
    async cancel() { calls.push("cancel"); return s.cancel; },
    async download() { calls.push("download"); if (s.downloadErr) throw s.downloadErr; return { bytes: s.body, mime: "application/octet-stream" }; },
  };
  return { provider, calls, inputs, s };
}

function seed() {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'wira@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const other = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Sari', 'sari@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi", kind: "retainer", year: 2026 }).id;
  const file = (projectId: number, name: string, mime: string, status = "ready") =>
    Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status) VALUES (?, ?, ?, ?, 10, ?, ?)").run(projectId, name, `projects/${projectId}/${name.replace(/\W/g, "")}`, mime, user, status).lastInsertRowid);
  // Lewati jeda minimum antarpertanyaan status supaya uji tidak perlu menunggu.
  const due = (minutes = 1) => db.prepare("UPDATE media_jobs SET polled_at=datetime('now', ?)").run(`-${minutes} minutes`);
  // Job video (belum ada model video yang ditawarkan): dicatat langsung seperti sudah terkirim.
  const videoJob = () => Number(db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, request_id, status_url, response_url, cancel_url) VALUES (?,?,'video','kling26-t2v','kafe',0.35,'rv','q/rv/status','q/rv','q/rv/cancel')").run(p1, user).lastInsertRowid);
  const job = (id: number) => db.prepare("SELECT status, error, attempts, file_id, est_usd FROM media_jobs WHERE id=?").get(id) as { status: string; error: string | null; attempts: number; file_id: number | null; est_usd: number };
  return { db, user, other, p1, p2, file, due, job, videoJob };
}
const err = (r: { ok: boolean; error?: string }) => r.error ?? "";

test("media: masukan diperiksa per model sebelum penyedia dihubungi", async () => {
  const { db, user, p1, p2, file } = seed();
  const { store } = fakeStore();
  const { provider, calls, inputs } = fakeProvider();
  const base = { projectId: p1, userId: user };
  assert.match(err(await createJob(db, store, provider, { ...base, model: "tidak-ada", prompt: "kafe" })), /jenis yang tersedia/);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb2", prompt: "kafe senja", ratio: "16:9" })), /jenis yang tersedia/, "model pensiun tidak bisa dipilih lewat permintaan langsung");
  assert.ok(mediaModel("nb2") && !OFFERED_MODELS.some((m) => m.key === "nb2"), "model pensiun tetap berlabel di riwayat, tidak ditawarkan");
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3", prompt: "  ", ratio: "16:9" })), /deskripsi/i);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3", prompt: "x".repeat(2001), ratio: "16:9" })), /terlalu panjang/);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3", prompt: "kafe senja", ratio: "7:3" })), /rasio/);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "kling26-t2v", prompt: "kafe senja", ratio: "16:9", duration: 5 })), /jenis yang tersedia/, "video fal.ai dipensiunkan");
  const only = (prefix: string) => ({ has: (e: string) => e.startsWith(prefix) });
  assert.equal(videoOn(null), false);
  assert.equal(videoOn(only("gemini")), false, "tanpa Higgsfield tidak ada video");
  assert.equal(videoOn(only("bytedance/")), true);
  assert.deepEqual(availableModels(only("gemini")).map((m) => m.key), ["nb3", "nb3-edit"]);
  assert.deepEqual(availableModels(only("bytedance/")).map((m) => m.key), ["sdr5", "sdr5-edit", "hsd25-t2v", "hsd25-i2v"]);
  assert.equal(defaultModel(provider, "image", false), "nb3", "dua jalur: gambar bawaan tetap Nano Banana 3");
  assert.equal(defaultModel(only("bytedance/"), "image", true), "sdr5-edit", "tanpa Gemini jatuh ke Seedream");
  assert.equal(defaultModel(only("gemini"), "video", false), undefined);
  assert.equal(defaultModel(provider, "video", true), "hsd25-i2v");
  assert.deepEqual(availableModels(provider).filter((row) => row.kind !== "model").map((row) => [row.key, sourcePair(row)]),
    [["nb3", "nb3-edit"], ["nb3-edit", null], ["sdr5", "sdr5-edit"], ["sdr5-edit", null], ["hsd25-t2v", "hsd25-i2v"], ["hsd25-i2v", null]],
    "unggah gambar memindahkan jenis teks ke pasangannya dari model yang sama");
  assert.equal(fitRatio("nb3", "4:5"), "4:5");
  assert.equal(fitRatio("sdr5", "4:5"), "9:16", "Seedream tanpa 4:5 jatuh ke vertikal");
  assert.equal(fitRatio("hsd25-t2v", "4:3"), "4:3");
  assert.equal(fitRatio("sdr5-edit", "1:1"), null, "ubah gambar mengikuti acuan");
  assert.equal(fitRatio(undefined, "1:1"), null);
  const pdf = file(p1, "denah.pdf", "application/pdf"), foreign = file(p2, "lain.png", "image/png"), pending = file(p1, "belum.png", "image/png", "pending"), img = file(p1, "fasad.png", "image/png");
  for (const sourceFileId of [null, pdf, foreign, pending]) assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3-edit", prompt: "ganti dinding", sourceFileId })), /gambar acuan/);
  assert.deepEqual(calls, [], "penolakan di atas tidak menyentuh penyedia");
  assert.deepEqual(sourceImages(db, p1).map((f) => f.name), ["fasad.png"]);

  const r = await createJob(db, store, provider, { ...base, model: "nb3-edit", prompt: "dinding bata ekspos", ratio: "1:1", sourceFileId: img });
  assert.ok(r.ok);
  assert.deepEqual(inputs[0], { prompt: "dinding bata ekspos", aspectRatio: "1:1", imageSize: "1K", sourceUrl: "https://bucket.test/projects/1/fasadpng?exp=3600" }, "ubah gambar menerima rasio bila diminta");
  assert.deepEqual(calls, ["estimate", "submit gemini-nano-banana-3"]);
  assert.deepEqual(listJobs(db, p1).map((j) => [j.kind, j.status, j.params, j.source_name, j.user]), [["image", "queued", { ratio: "1:1" }, "fasad.png", "Wira"]]);
  assert.deepEqual(listJobs(db, p2), [], "job tidak terlihat dari proyek lain");
  assert.deepEqual(inputFor(mediaModel("nb3")!, "a", { ratio: "16:9" }, null), { prompt: "a", aspectRatio: "16:9", imageSize: "1K" });
  assert.deepEqual(inputFor(mediaModel("nb3-edit")!, "a", {}, "https://x/acuan.png"), { prompt: "a", imageSize: "1K", sourceUrl: "https://x/acuan.png" });
  assert.throws(() => inputFor(mediaModel("kling26-t2v")!, "a", {}, null), MediaError);
  assert.deepEqual(inputFor(mediaModel("sdr5")!, "a", { ratio: "16:9" }, null), { prompt: "a", resolution: "1.5k", aspect_ratio: "16:9" });
  assert.deepEqual(inputFor(mediaModel("sdr5-edit")!, "a", {}, "https://x/a.png"), { prompt: "a", image_urls: ["https://x/a.png"], resolution: "1.5k", aspect_ratio: "auto" });
  assert.deepEqual(inputFor(mediaModel("sdr5-edit")!, "a", { ratio: "16:9" }, "https://x/a.png"), { prompt: "a", image_urls: ["https://x/a.png"], resolution: "1.5k", aspect_ratio: "16:9" });
  assert.deepEqual(inputFor(mediaModel("hsd25-t2v")!, "a", { ratio: "9:16", duration: 5 }, null), { prompt: "a", duration: 5, resolution: "720p", aspect_ratio: "9:16", output_format: "mp4", generate_audio: false });
  assert.deepEqual(inputFor(mediaModel("hsd25-i2v")!, "a", { duration: 10, audio: true }, "https://x/a.png"), { prompt: "a", image_url: "https://x/a.png", duration: 10, resolution: "720p", output_format: "mp4", generate_audio: true });
  assert.equal(new Set(MEDIA_MODELS.map((m) => m.key)).size, MEDIA_MODELS.length);
});

test("media: pagu bulanan, batas per permintaan, dan batas job aktif", async () => {
  const { db, user, other, p1 } = seed();
  const { store } = fakeStore();
  const { provider, calls, s } = fakeProvider({ price: 0.4 });
  const ask = (userId = user) => createJob(db, store, provider, { projectId: p1, userId, model: "nb3", prompt: "kafe senja", ratio: "1:1" });
  assert.equal(mediaUsage(db).budgetUsd, DEFAULT_MEDIA_BUDGET_USD);
  assert.equal(setMediaBudget(db, "0", user).ok, false);
  assert.equal(setMediaBudget(db, "abc", user).ok, false);
  assert.ok(setMediaBudget(db, "1", user).ok);

  s.price = MAX_JOB_USD + 0.01;
  assert.match(err(await ask()), /per permintaan/);
  s.price = 0.4;
  assert.ok((await ask()).ok);
  assert.ok((await ask()).ok);
  assert.match(err(await ask()), /melebihi sisa anggaran/, "0,80 + 0,40 > 1,00");
  assert.equal(db.prepare("SELECT COUNT(*) FROM media_jobs").pluck().get(), 2, "permintaan yang ditolak tidak membuat job");
  assert.deepEqual([mediaUsage(db).spentUsd, mediaUsage(db).images, mediaUsage(db).over], [0.8, 2, false]);

  // Gagal dan dibatalkan melepas cadangan pagu.
  db.prepare("UPDATE media_jobs SET status='failed' WHERE id=1").run();
  db.prepare("UPDATE media_jobs SET status='cancelled' WHERE id=2").run();
  assert.deepEqual([mediaUsage(db).spentUsd, mediaUsage(db).failed], [0, 1]);
  s.price = 1;
  assert.ok((await ask()).ok);
  assert.equal(mediaUsage(db).over, true);
  const before = calls.length;
  assert.match(err(await ask()), /telah tercapai/);
  assert.equal(calls.length, before, "pagu habis: penyedia tidak dihubungi sama sekali");
  assert.equal(mediaUsage(db, "2020-01").spentUsd, 0, "bulan lain tidak ikut dihitung");

  assert.ok(setMediaBudget(db, "100", user).ok);
  s.price = 0.01;
  db.prepare("DELETE FROM media_jobs").run();
  for (let i = 0; i < MAX_ACTIVE_PER_USER; i++) assert.ok((await ask()).ok);
  assert.match(err(await ask()), /masih memiliki 3 permintaan/);
  assert.ok((await ask(other)).ok, "batas aktif berlaku per orang");
});

test("media: harga tak pasti atau pengiriman gagal tidak meninggalkan biaya", async () => {
  const { db, user, p1, job } = seed();
  const { store } = fakeStore();
  const { provider, calls, s } = fakeProvider();
  const ask = () => createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "1:1" });
  s.estimateErr = new MediaError("Harganya tidak dapat dipastikan, jadi nggak dikirim.");
  assert.match(err(await ask()), /tidak dapat dipastikan/);
  assert.deepEqual(calls, ["estimate"], "tanpa harga, tidak ada yang dikirim");
  assert.equal(db.prepare("SELECT COUNT(*) FROM media_jobs").pluck().get(), 0);
  s.estimateErr = null;
  s.submitErr = new MediaError("Penyedia menolak permintaan (kirim 403): saldo habis");
  assert.match(err(await ask()), /saldo habis/);
  assert.deepEqual([job(1).status, job(1).error, mediaUsage(db).spentUsd], ["failed", "Penyedia menolak permintaan (kirim 403): saldo habis", 0]);
});

test("media: hasil diunduh sekali, disimpan sebagai berkas proyek, jenis dari isi berkas", async () => {
  const { db, user, p1, due, job } = seed();
  const { store, objects } = fakeStore();
  const { provider, calls, s } = fakeProvider();
  const r = await createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "16:9" });
  assert.ok(r.ok);
  await syncJob(db, store, provider, r.id);
  assert.equal(calls.filter((c) => c === "status").length, 0, "baru saja dikirim: belum waktunya bertanya");
  due();
  s.state = { state: "running" };
  await syncJob(db, store, provider, r.id);
  assert.equal(job(r.id).status, "running");
  due();
  s.state = { state: "done" };
  // Dua tab bertanya bersamaan: hanya satu yang mengunduh dan menyimpan.
  await Promise.all([syncJob(db, store, provider, r.id), syncJob(db, store, provider, r.id)]);
  assert.equal(calls.filter((c) => c === "download").length, 1);
  assert.equal(objects.size, 1);
  const f = db.prepare("SELECT id, name, mime, size_bytes, status, uploaded_by, object_key FROM files").all() as { id: number; name: string; mime: string; size_bytes: number; status: string; uploaded_by: number; object_key: string }[];
  assert.deepEqual(f.map((x) => [x.name, x.mime, x.size_bytes, x.status, x.uploaded_by]), [[`AI gambar ${r.id}.png`, "image/png", PNG.byteLength, "ready", user]], "jenis dari isi, bukan dari header penyedia");
  assert.ok(objects.has(f[0].object_key) && /^projects\/1\/[0-9a-f]{32}$/.test(f[0].object_key));
  assert.deepEqual([job(r.id).status, job(r.id).file_id], ["done", f[0].id]);
  assert.deepEqual(listJobs(db, p1).map((j) => [j.status, j.file_id, j.file_mime]), [["done", f[0].id, "image/png"]]);
  const n = calls.length;
  due();
  await syncJob(db, store, provider, r.id);
  assert.equal(calls.length, n, "job selesai tidak ditanyakan lagi");
  // Berkas dihapus dari panel Berkas: riwayat dan biayanya tetap.
  db.prepare("DELETE FROM files WHERE id=?").run(f[0].id);
  assert.deepEqual(listJobs(db, p1).map((j) => [j.status, j.file_id]), [["done", null]]);
  assert.equal(mediaUsage(db).spentUsd, 0.08);
});

test("media: isi yang bukan media ditolak; gangguan sementara dicoba lagi dengan berkas yang sama", async () => {
  const { db, user, p1, due, job, videoJob } = seed();
  const { store, objects, failPuts } = fakeStore();
  const { provider, s } = fakeProvider();
  const ask = () => createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "16:9" });
  s.state = { state: "done" };

  const a = await ask();
  assert.ok(a.ok);
  s.body = new TextEncoder().encode("<html>bukan gambar, hanya halaman galat</html>");
  due();
  await syncJob(db, store, provider, a.id);
  assert.deepEqual([job(a.id).status, objects.size], ["failed", 0]);
  assert.match(job(a.id).error!, /tidak didukung/);

  const b = { id: videoJob() };
  s.body = PNG;
  due();
  await syncJob(db, store, provider, b.id);
  assert.equal(job(b.id).status, "failed", "gambar untuk job video ditolak");

  const c = { id: videoJob() };
  s.body = MP4;
  failPuts(1);
  due();
  await syncJob(db, store, provider, c.id);
  assert.deepEqual([job(c.id).status, job(c.id).attempts, objects.size], ["running", 1, 0]);
  const pendingFile = job(c.id).file_id;
  assert.equal(db.prepare("SELECT status FROM files WHERE id=?").pluck().get(pendingFile), "pending", "baris berkas dibuat sebelum objek ditulis");
  due();
  await syncJob(db, store, provider, c.id);
  assert.deepEqual([job(c.id).status, job(c.id).file_id, objects.size], ["done", pendingFile, 1], "percobaan ulang memakai baris dan kunci yang sama");
  assert.equal(db.prepare("SELECT mime FROM files WHERE id=?").pluck().get(pendingFile), "video/mp4");

  const d = await ask();
  assert.ok(d.ok);
  s.downloadErr = new MediaRetry("Unduhan hasil terputus.");
  for (let i = 0; i < 5; i++) { due(); await syncJob(db, store, provider, d.id); }
  assert.equal(job(d.id).status, "failed");
  assert.match(job(d.id).error!, /gagal diambil/);
});

test("media: gangguan status tidak menggagalkan job; gagal di penyedia, kedaluwarsa, dan batal", async () => {
  const { db, user, p1, due, job } = seed();
  const { store } = fakeStore();
  const { provider, s } = fakeProvider();
  const ask = () => createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "16:9" });
  const a = await ask();
  assert.ok(a.ok);
  s.statusErr = new MediaRetry("Penyedia AI lagi nggak bisa dihubungi.");
  for (let i = 0; i < 8; i++) { due(); await syncJob(db, store, provider, a.id); }
  assert.deepEqual([job(a.id).status, job(a.id).attempts], ["queued", 0]);
  s.statusErr = null;
  s.state = { state: "failed", error: "Konten ditolak filter keamanan." };
  due();
  await syncJob(db, store, provider, a.id);
  assert.deepEqual([job(a.id).status, job(a.id).error], ["failed", "Konten ditolak filter keamanan."]);

  s.state = { state: "queued" };
  const b = await ask();
  assert.ok(b.ok);
  assert.equal(await syncJobs(db, store, provider, p1), 1);
  db.prepare("UPDATE media_jobs SET created_at=datetime('now','-25 hours') WHERE id=?").run(b.id);
  assert.equal(await syncJobs(db, store, provider, null), 0);
  assert.match(job(b.id).error!, /tidak selesai dalam satu hari/);

  // Dicadangkan tetapi tidak pernah tercatat terkirim (proses berhenti di tengah).
  db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, created_at) VALUES (?,?,'image','nb2','x',0.08, datetime('now','-3 minutes'))").run(p1, user);
  const orphan = Number(db.prepare("SELECT MAX(id) FROM media_jobs").pluck().get());
  await syncJob(db, store, provider, orphan);
  assert.match(job(orphan).error!, /tidak selesai/);

  const c = await ask();
  assert.ok(c.ok);
  assert.equal((await cancelJob(db, provider, p1 + 1, c.id)).ok, false, "lewat proyek lain ditolak");
  s.cancel = false;
  assert.match(err(await cancelJob(db, provider, p1, c.id)), /sudah diproses/);
  assert.equal(job(c.id).status, "queued");
  s.cancel = true;
  assert.ok((await cancelJob(db, provider, p1, c.id)).ok);
  assert.deepEqual([job(c.id).status, mediaUsage(db).spentUsd], ["cancelled", 0]);
  assert.match(err(await cancelJob(db, provider, p1, c.id)), /sudah selesai/);
});

test("sniffMedia mengenali hanya format yang ditampilkan app", () => {
  assert.deepEqual(sniffMedia(PNG), { mime: "image/png", ext: "png" });
  assert.deepEqual(sniffMedia(MP4), { mime: "video/mp4", ext: "mp4" });
  assert.equal(sniffMedia(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))?.mime, "image/jpeg");
  assert.equal(sniffMedia(new TextEncoder().encode("RIFF0000WEBPVP8 ...."))?.mime, "image/webp");
  assert.equal(sniffMedia(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")), null);
  assert.equal(sniffMedia(new Uint8Array(4)), null);
});

// ---- Adaptor Google Gemini dengan fetch tiruan

const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const imageReply = (bytes = PNG) => jsonRes({ candidates: [{ content: { parts: [{ text: "Ini gambarnya." }, { inlineData: { mimeType: "image/png", data: b64(bytes) } }] }, finishReason: "STOP" }] });

function geminiWith(routes: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: string; method: string; key: string | null; body: string | null; redirect: string | undefined }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    seen.push({ url, method: init.method ?? "GET", key: new Headers(init.headers).get("x-goog-api-key"), body: typeof init.body === "string" ? init.body : null, redirect: init.redirect });
    return routes(url, init);
  }) as typeof fetch;
  return { g: createGeminiProvider(geminiConfigFromEnv({ GEMINI_API_KEY: "kunci-uji" })!, fetchFn), seen };
}

test("gemini: konfigurasi dari env", () => {
  assert.equal(geminiConfigFromEnv({}), null);
  assert.equal(geminiConfigFromEnv({ GEMINI_API_KEY: "  " }), null);
  assert.equal(geminiConfigFromEnv({ GEMINI_API_KEY: "kunci\u200bselundup" }), null, "karakter tak terlihat ditolak");
  assert.deepEqual(geminiConfigFromEnv({ GEMINI_API_KEY: " AIza-abc \n" }), { key: "AIza-abc", api: "https://generativelanguage.googleapis.com" });
  assert.deepEqual(geminiConfigFromEnv({ GEMINI_API_KEY: "k", GEMINI_TEST_ORIGIN: "http://127.0.0.1:3398/" }), { key: "k", api: "http://127.0.0.1:3398" });
  assert.equal(geminiConfigFromEnv({ GEMINI_API_KEY: "k", GEMINI_TEST_ORIGIN: "bukan url" }), null);
});

test("gemini: harga tetap per model, model lain ditolak", async () => {
  const { g, seen } = geminiWith(() => imageReply());
  assert.equal(await g.estimate("gemini-nano-banana-3", { prompt: "a", imageSize: "1K" }), 0.05);
  await assert.rejects(g.estimate("fal-ai/nano-banana-2", {}), (e) => e instanceof MediaError && /tidak dapat dipastikan/.test(e.message));
  await assert.rejects(g.submit("fal-ai/nano-banana-2", {}), MediaError);
  assert.equal(seen.length, 0, "harga tidak memanggil Google");
});

test("gemini: teks ke gambar berjalan di latar, hasil diambil sekali lewat download", async () => {
  const { g, seen } = geminiWith(() => imageReply());
  const s = await g.submit("gemini-nano-banana-3", { prompt: "kafe senja", aspectRatio: "16:9", imageSize: "1K" });
  assert.match(s.statusUrl, /^gemini:[0-9a-f-]{36}$/);
  assert.equal(s.responseUrl, s.statusUrl);
  await g.idle();
  assert.equal(seen.length, 1);
  assert.deepEqual([seen[0].url, seen[0].method, seen[0].key, seen[0].redirect], ["https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent", "POST", "kunci-uji", "error"]);
  assert.deepEqual(JSON.parse(seen[0].body!), { contents: [{ parts: [{ text: "kafe senja" }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { imageSize: "1K", aspectRatio: "16:9" } } });
  assert.deepEqual(await g.status(s.statusUrl), { state: "done" });
  const url = await g.result(s.responseUrl, "image");
  const got = await g.download(url, 1000);
  assert.deepEqual([got.mime, got.bytes], ["image/png", PNG]);
  await assert.rejects(g.download(url, 4), (e) => e instanceof MediaError && /terlalu besar/.test(e.message));
  await assert.rejects(g.result(s.responseUrl, "video"), MediaError);
  assert.equal(await g.cancel(s.cancelUrl), false, "panggilan Google tidak bisa dibatalkan");
});

test("gemini: ubah gambar mengirim acuan dari storage tanpa kunci, sebagai inline_data", async () => {
  const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const { g, seen } = geminiWith((url) => (url.startsWith("https://bucket.test/") ? new Response(JPG) : imageReply()));
  const s = await g.submit("gemini-nano-banana-3", { prompt: "dinding bata", imageSize: "1K", sourceUrl: "https://bucket.test/projects/1/a?sig=x" });
  await g.idle();
  assert.deepEqual(seen.map((x) => [x.url, x.key]), [["https://bucket.test/projects/1/a?sig=x", null], ["https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent", "kunci-uji"]], "kunci tidak terkirim ke storage");
  const body = JSON.parse(seen[1].body!);
  assert.deepEqual(body.contents[0].parts, [{ text: "dinding bata" }, { inline_data: { mime_type: "image/jpeg", data: b64(JPG) } }]);
  assert.deepEqual(body.generationConfig.imageConfig, { imageSize: "1K" }, "rasio ikut gambar acuan");
  assert.deepEqual(await g.status(s.statusUrl), { state: "done" });

  const { g: g2, seen: seen2 } = geminiWith((url) => (url.startsWith("https://bucket.test/") ? new Response("<html>bukan gambar</html>") : imageReply()));
  const s2 = await g2.submit("gemini-nano-banana-3", { prompt: "x", imageSize: "1K", sourceUrl: "https://bucket.test/b" });
  await g2.idle();
  assert.deepEqual(await g2.status(s2.statusUrl), { state: "failed", error: "Gambar acuan harus berupa JPG, PNG, atau WebP." });
  assert.equal(seen2.length, 1, "acuan tidak sah: Google tidak dipanggil");
});

test("gemini: penolakan, filter keamanan, dan jawaban tanpa gambar jadi kegagalan yang jelas", async () => {
  const cases: [Response | (() => Response), RegExp][] = [
    [jsonRes({ error: { code: 400, message: "Invalid value at 'generation_config.image_config'", status: "INVALID_ARGUMENT" } }, 400), /Google menolak permintaan \(400\): Invalid value/],
    [jsonRes({ error: { code: 403, message: "API key not valid", status: "PERMISSION_DENIED" } }, 403), /Kunci API Gemini ditolak \(403\)/],
    [jsonRes({ promptFeedback: { blockReason: "SAFETY" } }), /filter keamanan Google \(SAFETY\)/],
    [jsonRes({ candidates: [{ content: { parts: [] }, finishReason: "IMAGE_SAFETY" }] }), /tidak membuat gambar ini \(IMAGE_SAFETY\)/],
    [jsonRes({ candidates: [{ content: { parts: [{ text: "Saya tidak bisa membuat gambar itu." }] }, finishReason: "STOP" }] }), /tidak mengembalikan gambar: Saya tidak bisa/],
    [jsonRes({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: b64(new TextEncoder().encode("<svg>bukan png</svg>")) } }] } }] }), /tidak didukung/],
  ];
  for (const [res, want] of cases) {
    let n = 0;
    const { g } = geminiWith(() => { n++; return typeof res === "function" ? res() : res.clone(); });
    const s = await g.submit("gemini-nano-banana-3", { prompt: "a", imageSize: "1K" });
    await g.idle();
    const st = await g.status(s.statusUrl);
    assert.equal(st.state, "failed");
    assert.match((st as { error: string }).error, want);
    assert.equal(n, 1, "penolakan tidak diulang");
  }
});

test("gemini: gangguan sementara dicoba sekali lagi; restart server dan job fal lama jadi gagal", async () => {
  let n = 0;
  const { g } = geminiWith(() => (++n === 1 ? jsonRes({ error: { message: "overloaded" } }, 503) : imageReply()));
  const s = await g.submit("gemini-nano-banana-3", { prompt: "a", imageSize: "1K" });
  assert.deepEqual(await g.status(s.statusUrl), { state: "running" });
  await g.idle();
  assert.deepEqual([n, (await g.status(s.statusUrl)).state], [2, "done"]);

  let m = 0;
  const { g: g2 } = geminiWith(() => { m++; return jsonRes({ error: { message: "quota" } }, 429); });
  const s2 = await g2.submit("gemini-nano-banana-3", { prompt: "a", imageSize: "1K" });
  await g2.idle();
  const st = await g2.status(s2.statusUrl);
  assert.deepEqual([m, st.state], [2, "failed"]);
  assert.match((st as { error: string }).error, /sibuk atau mengalami gangguan \(429\): quota/);

  // Provider baru = proses server baru: hasil di memori proses lama sudah hilang.
  const { g: fresh } = geminiWith(() => imageReply());
  assert.match((await fresh.status(s.statusUrl) as { error: string }).error, /server dimulai ulang/);
  await assert.rejects(fresh.download(s.responseUrl, 1000), MediaError);
  assert.match((await fresh.status("https://queue.fal.run/fal-ai/x/requests/abc/status") as { error: string }).error, /fal\.ai/);
});

test("gemini: lewat lib/media, hasil tersimpan sebagai berkas proyek", async () => {
  const { db, user, p1, due, job } = seed();
  const { store, objects } = fakeStore();
  const { g } = geminiWith(() => imageReply());
  const r = await createJob(db, store, g, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "4:5" });
  assert.ok(r.ok && r.estUsd === 0.05);
  await g.idle();
  due();
  await syncJob(db, store, g, r.id);
  assert.deepEqual([job(r.id).status, objects.size], ["done", 1]);
  assert.equal(db.prepare("SELECT name FROM files").pluck().get(), `AI gambar ${r.id}.png`);
});

test("media: hasil generate untuk moodboard tersimpan sebagai gambar board", async () => {
  const { db, user, p1, due } = seed();
  const { store } = fakeStore();
  const { provider, s } = fakeProvider();
  const a = await createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "16:9", board: true });
  const b = await createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe pagi", ratio: "16:9" });
  assert.ok(a.ok && b.ok);
  assert.deepEqual(db.prepare("SELECT board FROM media_jobs ORDER BY id").pluck().all(), [1, 0]);
  due();
  s.state = { state: "done" };
  await syncJob(db, store, provider, a.id);
  await syncJob(db, store, provider, b.id);
  assert.deepEqual(db.prepare("SELECT name, board FROM files ORDER BY id").all().map((f) => Object.values(f as object)), [[`AI gambar ${a.id}.png`, 1], [`AI gambar ${b.id}.png`, 0]]);
});

test("media: ubahan papan material di moodboard tetap papan material", async () => {
  const { db, user, p1, due } = seed();
  const { store } = fakeStore();
  const { provider, inputs, s } = fakeProvider();
  const params = (id: number) => JSON.parse(db.prepare("SELECT params FROM media_jobs WHERE id=?").pluck().get(id) as string);
  const base = { projectId: p1, userId: user, prompt: "papan material" };
  const make = async (o: Partial<Parameters<typeof createJob>[3]>) => {
    const r = await createJob(db, store, provider, { ...base, model: "nb3", ...o });
    assert.ok(r.ok);
    due();
    s.state = { state: "done" };
    await syncJob(db, store, provider, r.id);
    return { id: r.id, file: db.prepare("SELECT file_id FROM media_jobs WHERE id=?").pluck().get(r.id) as number };
  };
  const sheet = await make({ ratio: "3:4", board: true, sheet: ["TERASO", "LAMPU"], photos: [new Uint8Array([1]), new Uint8Array([2])] });
  const old = await make({ ratio: "16:9", board: true });
  assert.deepEqual([params(sheet.id), params(old.id)], [{ ratio: "3:4", sheet: true, labels: ["TERASO", "LAMPU"] }, { ratio: "16:9" }]);
  assert.match(historyText(mediaHistory(db, p1, user, { board: true })), /berlabel TERASO, LAMPU/, "isi papan terbaca di permintaan lanjutan");
  assert.ok(!("sheet" in inputs[0]) && !("labels" in inputs[0]), "penanda tidak dikirim ke penyedia");
  assert.equal("photoUrls" in inputs[0], false, "model tanpa acuan tidak menerima foto");
  const edit = await make({ model: "nb3-edit", board: true, sourceFileId: sheet.file });
  assert.deepEqual(params(edit.id), { sheet: true });
  assert.deepEqual(params((await make({ model: "nb3-edit", board: true, sourceFileId: edit.file })).id), { sheet: true }, "ubahan dari ubahan");
  assert.deepEqual(params((await make({ model: "nb3-edit", board: true, sourceFileId: old.file })).id), {}, "gambar ruang lama bukan papan");
  assert.deepEqual(params((await make({ model: "nb3-edit", sourceFileId: sheet.file })).id), {}, "di Pembuatan media bukan papan");
  // Foto acuan papan baru: semuanya dikirim, dengan atau tanpa lampiran.
  const photos = [new Uint8Array([1]), new Uint8Array([2])];
  for (const [i, sourceFileId] of [null, old.file].entries()) {
    const r = await make({ model: "nb3-edit", board: true, sheet: ["TERASO"], photos, sourceFileId });
    const sent = inputs[inputs.length - 1] as { sourceUrl: string | null; photoUrls: string[] };
    assert.deepEqual([sent.sourceUrl, new Set(sent.photoUrls).size], [null, 2], String(i));
    assert.equal(db.prepare("SELECT source_file_id FROM media_jobs WHERE id=?").pluck().get(r.id), sourceFileId);
  }
  assert.equal((await createJob(db, store, provider, { ...base, model: "nb3-edit", board: true })).ok, false, "tanpa foto dan tanpa gambar acuan");
});
