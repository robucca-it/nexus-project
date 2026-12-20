import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import {
  cancelJob, createJob, DEFAULT_MEDIA_BUDGET_USD, inputFor, listJobs, MAX_ACTIVE_PER_USER, MAX_JOB_USD, MEDIA_MODELS, mediaModel, OFFERED_MODELS, estimateFor, mediaUsage, setMediaBudget,
  sniffMedia, sourceImages, syncJob, syncJobs,
} from "../lib/media.ts";
import { createFalProvider, falConfigFromEnv, MediaError, MediaRetry, type MediaProvider, type RemoteState } from "../lib/mediaProvider.ts";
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
    async estimate(_e, input) { calls.push("estimate"); inputs.push(input); if (s.estimateErr) throw s.estimateErr; return s.price; },
    async submit(endpoint) { calls.push(`submit ${endpoint}`); if (s.submitErr) throw s.submitErr; s.n++; return { requestId: `r${s.n}`, statusUrl: `q/r${s.n}/status`, responseUrl: `q/r${s.n}`, cancelUrl: `q/r${s.n}/cancel` }; },
    async status() { calls.push("status"); if (s.statusErr) throw s.statusErr; return s.state; },
    async result(url) { calls.push("result"); return `https://v3.fal.media/${url}`; },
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
  const job = (id: number) => db.prepare("SELECT status, error, attempts, file_id, est_usd FROM media_jobs WHERE id=?").get(id) as { status: string; error: string | null; attempts: number; file_id: number | null; est_usd: number };
  return { db, user, other, p1, p2, file, due, job };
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
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3", prompt: "x".repeat(2001), ratio: "16:9" })), /kepanjangan/);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "nb3", prompt: "kafe senja", ratio: "7:3" })), /rasio/);
  assert.match(err(await createJob(db, store, provider, { ...base, model: "kling26-t2v", prompt: "kafe senja", ratio: "16:9", duration: 7 })), /durasi/);
  const pdf = file(p1, "denah.pdf", "application/pdf"), foreign = file(p2, "lain.png", "image/png"), pending = file(p1, "belum.png", "image/png", "pending"), img = file(p1, "fasad.png", "image/png");
  for (const sourceFileId of [null, pdf, foreign, pending]) assert.match(err(await createJob(db, store, provider, { ...base, model: "nb2-edit", prompt: "ganti dinding", sourceFileId })), /gambar acuan/);
  assert.deepEqual(calls, [], "penolakan di atas tidak menyentuh penyedia");
  assert.deepEqual(sourceImages(db, p1).map((f) => f.name), ["fasad.png"]);

  const r = await createJob(db, store, provider, { ...base, model: "kling26-i2v", prompt: "kamera maju pelan", duration: 10, audio: true, ratio: "1:1", sourceFileId: img });
  assert.ok(r.ok);
  assert.deepEqual(inputs[0], { prompt: "kamera maju pelan", start_image_url: "https://bucket.test/projects/1/fasadpng?exp=3600", duration: "10", generate_audio: true }, "rasio diabaikan untuk model yang mengikuti gambar");
  assert.deepEqual(calls, ["estimate", "submit fal-ai/kling-video/v2.6/pro/image-to-video"]);
  assert.deepEqual(listJobs(db, p1).map((j) => [j.kind, j.status, j.params, j.source_name, j.user]), [["video", "queued", { duration: 10, audio: true }, "fasad.png", "Wira"]]);
  assert.deepEqual(listJobs(db, p2), [], "job tidak terlihat dari proyek lain");
  assert.deepEqual(inputFor(mediaModel("nb2")!, "a", { ratio: "4:5" }, null), { prompt: "a", aspect_ratio: "4:5", num_images: 1, resolution: "1K" });
  assert.deepEqual(inputFor(mediaModel("nb3")!, "a", { ratio: "16:9" }, null), { prompt: "a", aspect_ratio: "16:9", num_images: 1, resolution: "1K" });
  assert.deepEqual(inputFor(mediaModel("nb3-edit")!, "a", {}, "https://x/acuan.png"), { prompt: "a", image_urls: ["https://x/acuan.png"], num_images: 1, resolution: "1K" });
  assert.deepEqual(inputFor(mediaModel("sd25-t2v")!, "a", { ratio: "9:16", duration: 10, audio: true }, null), { prompt: "a", duration: "10", aspect_ratio: "9:16", resolution: "720p", generate_audio: true });
  assert.deepEqual(inputFor(mediaModel("sd25-i2v")!, "a", { duration: 5 }, "https://x/acuan.png"), { prompt: "a", image_url: "https://x/acuan.png", duration: "5", resolution: "720p", generate_audio: false });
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
  assert.match(err(await ask()), /melebihi sisa pagu/, "0,80 + 0,40 > 1,00");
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
  assert.match(err(await ask()), /udah habis/);
  assert.equal(calls.length, before, "pagu habis: penyedia tidak dihubungi sama sekali");
  assert.equal(mediaUsage(db, "2020-01").spentUsd, 0, "bulan lain tidak ikut dihitung");

  assert.ok(setMediaBudget(db, "100", user).ok);
  s.price = 0.01;
  db.prepare("DELETE FROM media_jobs").run();
  for (let i = 0; i < MAX_ACTIVE_PER_USER; i++) assert.ok((await ask()).ok);
  assert.match(err(await ask()), /masih punya 3 permintaan/);
  assert.ok((await ask(other)).ok, "batas aktif berlaku per orang");
});

test("media: harga tak pasti atau pengiriman gagal tidak meninggalkan biaya", async () => {
  const { db, user, p1, job } = seed();
  const { store } = fakeStore();
  const { provider, calls, s } = fakeProvider();
  const ask = () => createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "1:1" });
  s.estimateErr = new MediaError("Harganya nggak bisa dipastikan, jadi nggak dikirim.");
  assert.match(err(await ask()), /nggak bisa dipastikan/);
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
  const { db, user, p1, due, job } = seed();
  const { store, objects, failPuts } = fakeStore();
  const { provider, s } = fakeProvider();
  const ask = (model = "nb3") => createJob(db, store, provider, { projectId: p1, userId: user, model, prompt: "kafe senja", ratio: "16:9", duration: 5 });
  s.state = { state: "done" };

  const a = await ask();
  assert.ok(a.ok);
  s.body = new TextEncoder().encode("<html>bukan gambar, hanya halaman galat</html>");
  due();
  await syncJob(db, store, provider, a.id);
  assert.deepEqual([job(a.id).status, objects.size], ["failed", 0]);
  assert.match(job(a.id).error!, /bukan format yang didukung/);

  const b = await ask("kling26-t2v");
  assert.ok(b.ok);
  s.body = PNG;
  due();
  await syncJob(db, store, provider, b.id);
  assert.equal(job(b.id).status, "failed", "gambar untuk job video ditolak");

  const c = await ask("kling26-t2v");
  assert.ok(c.ok);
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
  assert.match(job(b.id).error!, /Nggak selesai dalam sehari/);

  // Dicadangkan tetapi tidak pernah tercatat terkirim (proses berhenti di tengah).
  db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, created_at) VALUES (?,?,'image','nb2','x',0.08, datetime('now','-3 minutes'))").run(p1, user);
  const orphan = Number(db.prepare("SELECT MAX(id) FROM media_jobs").pluck().get());
  await syncJob(db, store, provider, orphan);
  assert.match(job(orphan).error!, /nggak selesai/);

  const c = await ask();
  assert.ok(c.ok);
  assert.equal((await cancelJob(db, provider, p1 + 1, c.id)).ok, false, "lewat proyek lain ditolak");
  s.cancel = false;
  assert.match(err(await cancelJob(db, provider, p1, c.id)), /Udah diproses/);
  assert.equal(job(c.id).status, "queued");
  s.cancel = true;
  assert.ok((await cancelJob(db, provider, p1, c.id)).ok);
  assert.deepEqual([job(c.id).status, mediaUsage(db).spentUsd], ["cancelled", 0]);
  assert.match(err(await cancelJob(db, provider, p1, c.id)), /udah selesai/);
});

test("sniffMedia mengenali hanya format yang ditampilkan app", () => {
  assert.deepEqual(sniffMedia(PNG), { mime: "image/png", ext: "png" });
  assert.deepEqual(sniffMedia(MP4), { mime: "video/mp4", ext: "mp4" });
  assert.equal(sniffMedia(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))?.mime, "image/jpeg");
  assert.equal(sniffMedia(new TextEncoder().encode("RIFF0000WEBPVP8 ...."))?.mime, "image/webp");
  assert.equal(sniffMedia(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>")), null);
  assert.equal(sniffMedia(new Uint8Array(4)), null);
});

// ---- Adaptor fal.ai dengan fetch tiruan

function falWith(routes: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const seen: { url: string; method: string; auth: string | null; body: string | null; redirect: string | undefined }[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    seen.push({ url, method: init.method ?? "GET", auth: new Headers(init.headers).get("authorization"), body: typeof init.body === "string" ? init.body : null, redirect: init.redirect });
    return routes(url, init);
  }) as typeof fetch;
  return { fal: createFalProvider(falConfigFromEnv({ FAL_KEY: "kunci-uji" })!, fetchFn), seen };
}
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("fal: konfigurasi dari env", () => {
  assert.equal(falConfigFromEnv({}), null);
  assert.equal(falConfigFromEnv({ FAL_KEY: "  " }), null);
  assert.equal(falConfigFromEnv({ FAL_KEY: "kunci​selundup" }), null, "karakter tak terlihat ditolak");
  const c = falConfigFromEnv({ FAL_KEY: " abc:def \n" })!;
  assert.deepEqual([c.key, c.queue, c.api, c.allowHttp], ["abc:def", "https://queue.fal.run", "https://api.fal.ai", false]);
  assert.ok(c.mediaHost.test("v3b.fal.media") && c.mediaHost.test("fal.media") && !c.mediaHost.test("fal.media.evil.test") && !c.mediaHost.test("notfal.media"));
});

test("fal: perkiraan harga gagal tertutup", async () => {
  let body: unknown = { currency: "USD", status: "complete", confidence: "exact", cost_subtotal: "0.080000000", items: [{ per_request: { maximum: null } }] };
  const { fal, seen } = falWith(() => jsonRes(body));
  assert.equal(await fal.estimate("fal-ai/nano-banana-2", { prompt: "a" }), 0.08);
  assert.deepEqual([seen[0].url, seen[0].method, seen[0].auth, seen[0].body], ["https://api.fal.ai/v1/models/pricing/estimate", "POST", "Key kunci-uji", JSON.stringify({ items: [{ endpoint_id: "fal-ai/nano-banana-2", input: { prompt: "a" } }] })]);
  body = { currency: "USD", status: "complete", confidence: "approximate", cost_subtotal: "0.35", items: [{ per_request: { maximum: "0.70" } }] };
  assert.equal(await fal.estimate("x/y", {}), 0.7, "batas atas dipakai bila ada");
  for (const bad of [
    { currency: "USD", status: "partial", confidence: "approximate", cost_subtotal: "0.08", items: [] },
    { currency: "USD", status: "complete", confidence: "unavailable", cost_subtotal: null, items: [] },
    { currency: "EUR", status: "complete", confidence: "exact", cost_subtotal: "0.08", items: [] },
    { currency: "USD", status: "complete", confidence: "exact", cost_subtotal: "0", items: [] },
    { currency: "USD", status: "complete", confidence: "exact", cost_subtotal: "murah", items: [] },
    null,
  ]) {
    body = bad;
    await assert.rejects(fal.estimate("x/y", {}), (e) => e instanceof MediaError && /nggak bisa dipastikan/.test(e.message));
  }
});

test("fal: endpoint tanpa perkiraan memakai harga daftar per gambar, tetap gagal tertutup", async () => {
  const notSupported = { currency: "USD", status: "partial", confidence: "unavailable", cost_subtotal: null, items: [{ index: 0, endpoint_id: "fal-ai/nano-banana-2", status: "unavailable", error: { type: "not_supported", message: "The endpoint does not support request estimates yet." }, per_request: null }] };
  let prices: unknown = { prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0.08, unit: "image", currency: "USD" }], next_cursor: null, has_more: false };
  let priceCode = 200;
  const { fal, seen } = falWith((url) => (url.includes("/pricing/estimate") ? jsonRes(notSupported) : jsonRes(prices, priceCode)));
  assert.equal(await fal.estimate("fal-ai/nano-banana-2", { prompt: "a", num_images: 1 }), 0.08);
  assert.deepEqual([seen[1].url, seen[1].method, seen[1].auth], ["https://api.fal.ai/v1/models/pricing?endpoint_id=fal-ai%2Fnano-banana-2", "GET", "Key kunci-uji"]);
  assert.ok(Math.abs((await fal.estimate("fal-ai/nano-banana-2", { prompt: "a", num_images: 3 })) - 0.24) < 1e-9, "dikali jumlah gambar");
  assert.equal(await fal.estimate("fal-ai/nano-banana-2", { prompt: "a" }), 0.08, "bawaan satu gambar");
  for (const [bad, input] of [
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0.02, unit: "megapixel", currency: "USD" }] }, {}],
    // Bentuk nyata untuk model yang ditagih per token (google/nano-banana-3, 14 Des 2026): bukan harga per gambar.
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 1, unit: "units", currency: "USD" }] }, {}],
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0.08, unit: "image", currency: "EUR" }] }, {}],
    [{ prices: [{ endpoint_id: "lain/model", unit_price: 0.08, unit: "image", currency: "USD" }] }, {}],
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0, unit: "image", currency: "USD" }] }, {}],
    [{ prices: [] }, {}],
    [null, {}],
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0.08, unit: "image", currency: "USD" }] }, { num_images: 1.5 }],
    [{ prices: [{ endpoint_id: "fal-ai/nano-banana-2", unit_price: 0.08, unit: "image", currency: "USD" }] }, { num_images: 9 }],
  ] as [unknown, Record<string, unknown>][]) {
    prices = bad;
    await assert.rejects(fal.estimate("fal-ai/nano-banana-2", { prompt: "a", ...input }), (e) => e instanceof MediaError && /nggak bisa dipastikan/.test(e.message), JSON.stringify(bad));
  }
  prices = {};
  priceCode = 503;
  await assert.rejects(fal.estimate("fal-ai/nano-banana-2", { prompt: "a" }), (e) => e instanceof MediaRetry);
});

test("fal: kirim, status, hasil, batal; kunci tidak pernah keluar dari host antrean", async () => {
  const Q = "https://queue.fal.run/fal-ai/nano-banana-2/requests/abc";
  let submitBody: unknown = { request_id: "abc", status_url: `${Q}/status`, response_url: Q, cancel_url: `${Q}/cancel` };
  let statusBody: unknown = { status: "IN_QUEUE" };
  let statusCode = 200;
  let resultBody: unknown = { images: [{ url: "https://v3b.fal.media/files/a/out.png", content_type: "image/png" }] };
  let cancelCode = 200;
  const { fal, seen } = falWith((url, init) => {
    if (url.endsWith("/status")) return jsonRes(statusBody, statusCode);
    if (url.endsWith("/cancel")) return jsonRes({}, cancelCode);
    if (init.method === "POST") return jsonRes(submitBody);
    return jsonRes(resultBody);
  });
  const s = await fal.submit("fal-ai/nano-banana-2", { prompt: "a" });
  assert.deepEqual(s, { requestId: "abc", statusUrl: `${Q}/status`, responseUrl: Q, cancelUrl: `${Q}/cancel` });
  assert.deepEqual([seen[0].url, seen[0].redirect], ["https://queue.fal.run/fal-ai/nano-banana-2", "error"]);
  submitBody = { request_id: "abc", status_url: "https://evil.test/status", response_url: Q, cancel_url: `${Q}/cancel` };
  await assert.rejects(fal.submit("fal-ai/nano-banana-2", {}), MediaError, "URL status di host lain ditolak");
  await assert.rejects(fal.status("https://evil.test/requests/abc/status"), MediaError);
  await assert.rejects(fal.status("https://queue.fal.run.evil.test/x/status"), MediaError);
  assert.ok(seen.every((r) => r.url.startsWith("https://queue.fal.run/")), "tidak ada permintaan ke host lain");

  assert.deepEqual(await fal.status(s.statusUrl), { state: "queued" });
  statusBody = { status: "IN_PROGRESS" };
  assert.deepEqual(await fal.status(s.statusUrl), { state: "running" });
  statusBody = { status: "COMPLETED" };
  assert.deepEqual(await fal.status(s.statusUrl), { state: "done" });
  statusBody = { status: "COMPLETED", error: "Content policy violation", error_type: "content_policy" };
  assert.deepEqual(await fal.status(s.statusUrl), { state: "failed", error: "Content policy violation" });
  statusCode = 404;
  assert.equal((await fal.status(s.statusUrl)).state, "failed");
  statusCode = 401;
  await assert.rejects(fal.status(s.statusUrl), MediaRetry, "kunci bermasalah tidak menggagalkan job");
  statusCode = 503;
  await assert.rejects(fal.status(s.statusUrl), MediaRetry);

  assert.equal(await fal.result(s.responseUrl, "image"), "https://v3b.fal.media/files/a/out.png");
  await assert.rejects(fal.result(s.responseUrl, "video"), MediaError, "bentuk hasil tidak cocok dengan jenis job");
  resultBody = { video: { url: "https://v3.fal.media/files/b/out.mp4" } };
  assert.equal(await fal.result(s.responseUrl, "video"), "https://v3.fal.media/files/b/out.mp4");
  for (const url of ["http://v3.fal.media/x.mp4", "https://evil.test/x.mp4", "https://fal.media.evil.test/x.mp4", "file:///etc/passwd", "https://127.0.0.1/x.mp4"]) {
    resultBody = { video: { url } };
    await assert.rejects(fal.result(s.responseUrl, "video"), MediaError, url);
  }

  assert.equal(await fal.cancel(s.cancelUrl), true);
  cancelCode = 202;
  assert.equal(await fal.cancel(s.cancelUrl), false);
  cancelCode = 400;
  assert.equal(await fal.cancel(s.cancelUrl), false);
});

test("fal: penolakan dan unduhan", async () => {
  let res: () => Response = () => jsonRes({ detail: [{ msg: "prompt terlalu\npanjang", loc: ["body", "prompt"] }] }, 422);
  const { fal, seen } = falWith(() => res());
  await assert.rejects(fal.submit("a/b", {}), (e) => e instanceof MediaError && e.message === "Penyedia menolak permintaan (kirim 422): prompt terlalu panjang");
  res = () => jsonRes({ detail: "Unauthorized" }, 401);
  await assert.rejects(fal.submit("a/b", {}), (e) => e instanceof MediaError && /API key penyedia ditolak/.test(e.message));
  res = () => jsonRes({}, 429);
  await assert.rejects(fal.submit("a/b", {}), MediaRetry);

  res = () => new Response(new Uint8Array([1, 2, 3, 4, 5]), { headers: { "content-type": "image/png; charset=binary" } });
  const got = await fal.download("https://v3.fal.media/files/a/out.png", 10);
  assert.deepEqual([[...got.bytes], got.mime], [[1, 2, 3, 4, 5], "image/png"]);
  assert.deepEqual([seen.at(-1)!.auth, seen.at(-1)!.redirect], [null, "error"], "unduhan tanpa kunci dan tanpa mengikuti pengalihan");
  await assert.rejects(fal.download("https://v3.fal.media/files/a/out.png", 4), (e) => e instanceof MediaError && /terlalu besar/.test(e.message));
  res = () => new Response(new Uint8Array(0));
  await assert.rejects(fal.download("https://v3.fal.media/x", 10), MediaError);
  res = () => new Response("hilang", { status: 404 });
  await assert.rejects(fal.download("https://v3.fal.media/x", 10), MediaError);
  res = () => new Response("sibuk", { status: 503 });
  await assert.rejects(fal.download("https://v3.fal.media/x", 10), MediaRetry);
});

test("media: harga Seedance gambar ke video = perkiraan tertinggi teks ke video di semua rasio, gagal tertutup", async () => {
  const seen: [string, Record<string, unknown>][] = [];
  const byRatio: Record<string, number> = { "21:9": 2.31, "16:9": 2.33, "4:3": 2.2, "1:1": 2.1, "3:4": 2.2, "9:16": 2.33 };
  let fail = false;
  const { provider } = fakeProvider();
  provider.estimate = async (endpoint, input) => { seen.push([endpoint, input]); if (fail && input.aspect_ratio === "1:1") throw new MediaError("tidak bisa dipastikan"); return byRatio[input.aspect_ratio as string]; };
  const m = mediaModel("sd25-i2v")!;
  const input = inputFor(m, "kamera maju", { duration: 5, audio: true }, "https://x/acuan.png");
  assert.equal(await estimateFor(provider, m, input), 2.33);
  assert.equal(seen.length, 6);
  assert.ok(seen.every(([e, i]) => e === "bytedance/seedance-2.5/us/text-to-video" && !("image_url" in i) && i.duration === "5" && i.resolution === "720p" && i.generate_audio === true));
  assert.deepEqual(seen.map(([, i]) => i.aspect_ratio).sort(), ["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].sort());
  fail = true;
  await assert.rejects(estimateFor(provider, m, input), MediaError, "satu rasio gagal = permintaan tidak dikirim");
  seen.length = 0;
  provider.estimate = async (endpoint, input) => { seen.push([endpoint, input]); return 0.35; };
  await estimateFor(provider, mediaModel("kling26-i2v")!, { prompt: "a" });
  assert.deepEqual(seen.map(([e]) => e), ["fal-ai/kling-video/v2.6/pro/image-to-video"], "model lain langsung ke endpoint-nya");
});

test("media: hasil generate untuk moodboard tersimpan sebagai gambar board", async () => {
  const { db, user, p1, due } = seed();
  const { store } = fakeStore();
  const { provider, s } = fakeProvider();
  const a = await createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe senja", ratio: "16:9", board: true });
  const b = await createJob(db, store, provider, { projectId: p1, userId: user, model: "nb3", prompt: "kafe pagi", ratio: "16:9" });
  const v = await createJob(db, store, provider, { projectId: p1, userId: user, model: "kling26-t2v", prompt: "kafe", ratio: "16:9", duration: 5, board: true });
  assert.ok(a.ok && b.ok && v.ok);
  assert.deepEqual(db.prepare("SELECT board FROM media_jobs ORDER BY id").pluck().all(), [1, 0, 0], "video tidak pernah masuk moodboard");
  due();
  s.state = { state: "done" };
  await syncJob(db, store, provider, a.id);
  await syncJob(db, store, provider, b.id);
  assert.deepEqual(db.prepare("SELECT name, board FROM files ORDER BY id").all().map((f) => Object.values(f as object)), [[`AI gambar ${a.id}.png`, 1], [`AI gambar ${b.id}.png`, 0]]);
});
