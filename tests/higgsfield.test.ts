import { test } from "node:test";
import assert from "node:assert/strict";
import { createHiggsfieldProvider, higgsfieldConfigFromEnv } from "../lib/higgsfield.ts";
import { createGeminiProvider, createMediaRouter, geminiConfigFromEnv, MediaError, MediaRetry, type MediaProvider } from "../lib/mediaProvider.ts";
import { createJob, syncJob, mediaModel, inputFor, MAX_JOB_USD } from "../lib/media.ts";
import { openDb, createProject } from "../lib/db.ts";
import type { ObjectStore } from "../lib/storage.ts";

const MP4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0, 1, 2, 3, 4]);
const T2V = "bytedance/seedance-2.5/text-to-video";
const T2I = "bytedance/seedream/v5.0/pro/text-to-image";

type Seen = { url: string; method: string; auth: string | null; body: unknown };

/** Higgsfield tiruan: `routes` memetakan "METHOD path" ke jawaban. */
function fake(routes: Record<string, () => Response>) {
  const seen: Seen[] = [];
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const auth = new Headers(init?.headers).get("authorization");
    seen.push({ url, method, auth, body: init?.body ? JSON.parse(String(init.body)) : null });
    const path = url.replace("https://api.higgsfield.ai", "");
    const h = routes[`${method} ${path}`] ?? routes[`${method} ${url}`];
    return h ? h() : new Response("{}", { status: 404 });
  }) as typeof fetch;
  const hf = createHiggsfieldProvider(higgsfieldConfigFromEnv({ HF_CREDENTIALS: "kid:ksecret" })!, fetchFn);
  return { hf, seen };
}
const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("higgsfield: konfigurasi dari env", () => {
  assert.equal(higgsfieldConfigFromEnv({}), null);
  assert.equal(higgsfieldConfigFromEnv({ HF_CREDENTIALS: "tanpa-titik-dua" }), null);
  assert.equal(higgsfieldConfigFromEnv({ HF_CREDENTIALS: "a:b:c" }), null);
  assert.equal(higgsfieldConfigFromEnv({ HF_CREDENTIALS: ":b" }), null);
  assert.equal(higgsfieldConfigFromEnv({ HF_CREDENTIALS: "a\u200b:b" }), null, "karakter tak terlihat ditolak");
  assert.deepEqual(higgsfieldConfigFromEnv({ HF_CREDENTIALS: " id:sec \n" }), { auth: "Key id:sec", api: "https://api.higgsfield.ai" });
  assert.deepEqual(higgsfieldConfigFromEnv({ HF_CREDENTIALS: "id:sec", HF_TEST_ORIGIN: "http://127.0.0.1:3398/" }), { auth: "Key id:sec", api: "http://127.0.0.1:3398" });
});

test("higgsfield: harga per gambar dan per detik; model lain ditolak", async () => {
  const { hf, seen } = fake({});
  assert.equal(await hf.estimate(T2I, {}), 0.054);
  assert.equal(await hf.estimate(T2V, { duration: 5 }), 1.32);
  assert.equal(await hf.estimate(T2V, { duration: 10 }), 2.64);
  await assert.rejects(hf.estimate(T2V, { duration: 60 }), MediaError);
  // Semua durasi gambar ke video yang ditawarkan lolos estimasi dan batas per permintaan.
  for (const d of mediaModel("hsd25-i2v")!.durations!) assert.ok((await hf.estimate("bytedance/seedance-2.5/image-to-video", { duration: d })) <= MAX_JOB_USD, `${d} detik`);
  assert.equal(await hf.estimate("bytedance/seedance-2.5/image-to-video", { duration: 30 }), 7.92);
  await assert.rejects(hf.estimate("gemini-nano-banana-3", {}), MediaError);
  await assert.rejects(hf.submit("gemini-nano-banana-3", {}), MediaError);
  assert.equal(hf.has(T2V), true);
  assert.equal(hf.has("gemini-nano-banana-3"), false);
  assert.deepEqual(seen, [], "harga tidak memanggil API");
});

test("higgsfield: kirim, status, hasil, unduh tanpa kunci ke CDN", async () => {
  let state = "queued";
  const { hf, seen } = fake({
    [`POST /${T2V}`]: json({ status: "queued", request_id: "abc-123", status_url: "https://evil.test/x", cancel_url: "https://evil.test/y" }),
    "GET /requests/abc-123/status": () => json({ status: state, request_id: "abc-123", video: state === "completed" ? { url: "https://cdn.higgsfield.test/v.mp4" } : undefined })(),
    "GET https://cdn.higgsfield.test/v.mp4": () => new Response(MP4, { headers: { "content-type": "video/mp4" } }),
  });
  const input = inputFor(mediaModel("hsd25-t2v")!, "kafe senja", { ratio: "16:9", duration: 5 }, null);
  const s = await hf.submit(T2V, input);
  assert.deepEqual(s, { requestId: "abc-123", statusUrl: "hf:abc-123", responseUrl: "hf:abc-123", cancelUrl: "hf:abc-123" }, "URL dari jawaban tidak dipakai");
  assert.deepEqual(seen[0], { url: `https://api.higgsfield.ai/${T2V}`, method: "POST", auth: "Key kid:ksecret", body: input });
  assert.deepEqual(await hf.status(s.statusUrl), { state: "queued" });
  state = "in_progress";
  assert.deepEqual(await hf.status(s.statusUrl), { state: "running" });
  state = "completed";
  assert.deepEqual(await hf.status(s.statusUrl), { state: "done" });
  const url = await hf.result(s.responseUrl, "video");
  assert.equal(url, "https://cdn.higgsfield.test/v.mp4");
  const got = await hf.download(url, 1000);
  assert.deepEqual([...got.bytes], [...MP4]);
  assert.equal(seen.at(-1)!.auth, null, "kunci tidak ikut ke CDN");
  assert.ok(seen.filter((x) => x.url.startsWith("https://api.higgsfield.ai")).every((x) => x.auth === "Key kid:ksecret"));
  await assert.rejects(hf.download(url, 10), /terlalu besar/);
  await assert.rejects(hf.status("hf:../../x"), MediaError, "request_id disaring");
  await assert.rejects(hf.status("gemini:abc"), MediaError);
});

test("higgsfield: gagal, moderasi, batal, dan selesai tanpa URL tidak dianggap sukses", async () => {
  let body: unknown = { status: "nsfw" };
  const { hf } = fake({ "GET /requests/r1/status": () => json(body)() });
  assert.match((await hf.status("hf:r1") as { error: string }).error, /moderasi/);
  body = { status: "failed" };
  assert.match((await hf.status("hf:r1") as { error: string }).error, /gagal/);
  body = { status: "canceled" };
  assert.match((await hf.status("hf:r1") as { error: string }).error, /dibatalkan/);
  body = { status: "completed", images: [] };
  await assert.rejects(hf.result("hf:r1", "image"), /alamat hasil/);
  body = { status: "completed", images: [{ url: "http://plain.test/a.png" }] };
  await assert.rejects(hf.result("hf:r1", "image"), /alamat hasil/, "hanya https");
  body = { status: "in_progress" };
  await assert.rejects(hf.result("hf:r1", "image"), MediaRetry);
});

test("higgsfield: galat kirim dan status dipetakan jelas", async () => {
  const cases: [number, unknown, RegExp, typeof MediaError | typeof MediaRetry][] = [
    [401, { detail: "bad" }, /Kunci API Higgsfield ditolak/, MediaError],
    [403, { detail: "credits" }, /Saldo API Higgsfield/, MediaError],
    [422, { detail: [{ msg: "duration too long" }] }, /duration too long/, MediaError],
    [429, {}, /sibuk/, MediaRetry],
    [503, {}, /sibuk/, MediaRetry],
  ];
  for (const [status, b, re, cls] of cases) {
    const { hf } = fake({ [`POST /${T2I}`]: json(b, status) });
    await assert.rejects(hf.submit(T2I, { prompt: "a" }), (e: Error) => e instanceof cls && re.test(e.message));
  }
  const { hf } = fake({ "GET /requests/r2/status": json({}, 500), "GET /requests/r3/status": json({}, 404) });
  await assert.rejects(hf.status("hf:r2"), MediaRetry, "gangguan status tidak menggagalkan job");
  await assert.rejects(hf.status("hf:r3"), MediaError);
});

test("higgsfield: batal hanya berhasil selagi antre", async () => {
  const { hf, seen } = fake({ "POST /requests/q1/cancel": () => new Response(null, { status: 202 }), "POST /requests/q2/cancel": json({ detail: "started" }, 400) });
  assert.equal(await hf.cancel("hf:q1"), true);
  assert.equal(await hf.cancel("hf:q2"), false);
  assert.equal(seen[0].auth, "Key kid:ksecret");
});

test("router: dua jalur, tiap model dan job ke penyedianya", async () => {
  const calls: string[] = [];
  const mk = (name: string, ends: string[], prefix: string): MediaProvider => ({
    has: (e) => ends.includes(e),
    async estimate() { calls.push(`${name} estimate`); return 0.05; },
    async submit() { calls.push(`${name} submit`); return { requestId: "x", statusUrl: `${prefix}x`, responseUrl: `${prefix}x`, cancelUrl: `${prefix}x` }; },
    async status() { calls.push(`${name} status`); return { state: "done" }; },
    async result(u) { calls.push(`${name} result`); return name === "hf" ? "https://cdn/x" : u; },
    async cancel() { calls.push(`${name} cancel`); return true; },
    async download() { calls.push(`${name} download`); return { bytes: MP4, mime: "" }; },
  });
  const g = mk("gemini", ["gemini-nano-banana-3"], "gemini:");
  const h = mk("hf", [T2I, T2V], "hf:");
  const r = createMediaRouter(g, h);
  await r.submit("gemini-nano-banana-3", {});
  await r.submit(T2V, {});
  await r.status("gemini:1");
  await r.status("hf:1");
  await r.download("gemini:1", 10);
  await r.download("https://cdn/x", 10);
  await r.cancel("hf:1");
  assert.deepEqual(calls, ["gemini submit", "hf submit", "gemini status", "hf status", "gemini download", "hf download", "hf cancel"]);

  const onlyGemini = createMediaRouter(g, null);
  assert.equal(onlyGemini.has(T2V), false);
  await assert.rejects(onlyGemini.submit(T2V, {}), /belum aktif/);
  assert.deepEqual(await onlyGemini.status("hf:9"), { state: "failed", error: "Kunci penyedia untuk permintaan ini sudah dilepas." });
  const onlyHf = createMediaRouter(null, h);
  assert.equal(onlyHf.has("gemini-nano-banana-3"), false);
  assert.equal((await onlyHf.status("https://queue.fal.run/old")).state, "failed", "job fal lama tetap gagal dengan jelas");
});

test("higgsfield: lewat lib/media, video tersimpan sebagai berkas proyek", async () => {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'w@t.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const objects = new Map<string, Uint8Array>();
  const store = { presignGet: async (k: string) => `https://bucket.test/${k}`, put: async (k: string, b: Uint8Array) => void objects.set(k, b) } as unknown as ObjectStore;
  let state = "queued";
  const { hf } = fake({
    [`POST /${T2V}`]: json({ status: "queued", request_id: "v1" }),
    "GET /requests/v1/status": () => json({ status: state, video: { url: "https://cdn.test/v1.mp4" } })(),
    "GET https://cdn.test/v1.mp4": () => new Response(MP4),
  });
  const router = createMediaRouter(createGeminiProvider(geminiConfigFromEnv({ GEMINI_API_KEY: "g" })!), hf);
  const r = await createJob(db, store, router, { projectId: p, userId: user, model: "hsd25-t2v", prompt: "kafe senja", ratio: "16:9", duration: 5 });
  assert.ok(r.ok && r.estUsd === 1.32);
  const id = (r as { id: number }).id;
  await syncJob(db, store, router, id);
  assert.equal((db.prepare("SELECT status FROM media_jobs WHERE id=?").pluck().get(id)), "queued");
  state = "completed";
  db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
  await syncJob(db, store, router, id);
  const j = db.prepare("SELECT j.status, f.mime, f.name FROM media_jobs j JOIN files f ON f.id=j.file_id WHERE j.id=?").get(id) as { status: string; mime: string; name: string };
  assert.deepEqual(j, { status: "done", mime: "video/mp4", name: `AI video ${id}.mp4` });
  assert.equal(objects.size, 1);
});
