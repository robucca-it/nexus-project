import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { attachResult, contentBrief, contentItem, contentJobs, defaultRatio } from "../lib/contentMedia.ts";
import { createJob } from "../lib/media.ts";
import type { MediaProvider } from "../lib/mediaProvider.ts";
import type { ObjectStore } from "../lib/storage.ts";

function seed() {
  const db = openDb(":memory:");
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Rani','r@test.id','x','NRT','staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi", kind: "retainer", year: 2026 }).id;
  const p2 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Lain", kind: "retainer", year: 2026 }).id;
  const item = (projectId: number, platform: string, idea: string) =>
    Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption) VALUES (?, '2026-12-22', ?, 'Edukasi', ?, 'Caption kopi pagi')").run(projectId, platform, idea).lastInsertRowid);
  const job = (projectId: number, contentId: number | null, status: string, fileId: number | null = null, ago = "0 hours") =>
    Number(db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, status, est_usd, content_id, file_id, created_at) VALUES (?,?,'image','nb3','p',?,0.05,?,?,datetime('now', ?))").run(projectId, u, status, contentId, fileId, `-${ago}`).lastInsertRowid);
  const file = (projectId: number, contentId: number | null = null) =>
    Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status, content_id) VALUES (?, 'AI gambar.png', ?, 'image/png', 1, ?, 'ready', ?)").run(projectId, `k${Math.random()}`.replace(".", ""), u, contentId).lastInsertRowid);
  return { db, u, p1, p2, item, job, file };
}

test("visual konten: rasio bawaan per platform", () => {
  assert.equal(defaultRatio("Instagram Feed"), "4:5");
  assert.equal(defaultRatio("Instagram Reels"), "9:16");
  assert.equal(defaultRatio("Instagram Story"), "9:16");
  assert.equal(defaultRatio("TikTok"), "9:16");
  assert.equal(defaultRatio("Lainnya"), "1:1");
});

test("visual konten: bahan prompt dari strategi dan isi posting, tanpa brief mentah", () => {
  const { db, p1, p2, item } = seed();
  db.prepare("INSERT INTO content_strategies (project_id, brief, audience, tone, pillars) VALUES (?, 'RAHASIA brief klien', 'Pekerja muda', 'Hangat', ?)").run(p1, JSON.stringify([{ name: "Edukasi", goal: "Kenalkan biji kopi", share: 100 }]));
  const id = item(p1, "Instagram Feed", "Cara seduh V60");
  assert.equal(contentItem(db, p2, id), undefined, "butir proyek lain tidak terbaca");
  const t = contentBrief(db, p1, contentItem(db, p1, id)!);
  for (const re of [/klien Kopi Senja/, /Platform: Instagram Feed/, /Audiens: Pekerja muda/, /Tone: Hangat/, /Pilar: Edukasi \(Kenalkan biji kopi\)/, /Ide: Cara seduh V60/, /Caption: Caption kopi pagi/]) assert.match(t, re);
  assert.doesNotMatch(t, /RAHASIA/);
  assert.doesNotMatch(t, /Script|Hook/, "bagian kosong tidak ditulis");
});

test("visual konten: daftar hasil per posting dan pelampiran hanya untuk hasil sendiri", () => {
  const { db, p1, p2, item, job, file } = seed();
  const a = item(p1, "Instagram Feed", "A"), b = item(p1, "TikTok", "B"), x = item(p2, "TikTok", "X");
  const fa = file(p1), fGone = file(p1);
  const done = job(p1, a, "done", fa), run = job(p1, a, "running"), oldFail = job(p1, a, "failed", null, "2 days"), noFile = job(p1, a, "done", fGone);
  db.prepare("DELETE FROM files WHERE id=?").run(fGone);
  const plain = job(p1, null, "done", file(p1));
  const other = job(p2, x, "done", file(p2));
  const m = contentJobs(db, p1, [a, b]);
  assert.deepEqual(m.get(a)?.map((j) => [j.id, j.attached]), [[run, 0], [done, 0]], "gagal lama dan hasil yang berkasnya dihapus tidak tampil");
  assert.equal(m.get(b), undefined);
  assert.ok(oldFail && noFile);

  assert.deepEqual(attachResult(db, p1, plain), { ok: false, error: "Hasilnya nggak ketemu." }, "job Generate biasa tidak bisa dilampirkan ke konten");
  assert.deepEqual(attachResult(db, p1, other), { ok: false, error: "Hasilnya nggak ketemu." }, "job proyek lain tidak bisa");
  assert.deepEqual(attachResult(db, p1, run), { ok: false, error: "Hasilnya nggak ketemu." }, "belum selesai");
  assert.equal(db.prepare("SELECT content_id FROM files WHERE id=?").pluck().get(fa), null, "hasil tidak otomatis jadi lampiran");
  assert.deepEqual(attachResult(db, p1, done), { ok: true, contentId: a });
  assert.equal(db.prepare("SELECT content_id FROM files WHERE id=?").pluck().get(fa), a);
  assert.equal(contentJobs(db, p1, [a]).get(a)?.find((j) => j.id === done)?.attached, 1);
  assert.deepEqual(attachResult(db, p1, done), { ok: false, error: "Udah dilampirkan." });
});

test("visual konten: createJob menolak posting dari proyek lain", async () => {
  const { db, u, p1, p2, item } = seed();
  const x = item(p2, "TikTok", "X"), a = item(p1, "TikTok", "A");
  const calls: string[] = [];
  const provider = {
    async estimate() { calls.push("estimate"); return 0.05; },
    async submit() { calls.push("submit"); return { requestId: "r1", statusUrl: "q/s", responseUrl: "q/r", cancelUrl: "q/c" }; },
  } as unknown as MediaProvider;
  const store = {} as ObjectStore;
  assert.deepEqual(await createJob(db, store, provider, { projectId: p1, userId: u, model: "nb3", prompt: "kopi", ratio: "4:5", contentId: x }), { ok: false, error: "Kontennya nggak ketemu." });
  assert.deepEqual(calls, []);
  const r = await createJob(db, store, provider, { projectId: p1, userId: u, model: "nb3", prompt: "kopi", ratio: "4:5", contentId: a });
  assert.ok(r.ok);
  assert.equal(db.prepare("SELECT content_id FROM media_jobs WHERE id=?").pluck().get(r.id), a);
  db.prepare("DELETE FROM content_items WHERE id=?").run(a);
  assert.equal(db.prepare("SELECT content_id FROM media_jobs WHERE id=?").pluck().get(r.id), null, "konten dihapus: riwayat biaya tetap");
});
