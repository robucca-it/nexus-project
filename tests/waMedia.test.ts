import { test } from "node:test";
import assert from "./assertId.ts";
import { createProject, openDb } from "../lib/db.ts";
import { startTurn } from "../lib/assistant.ts";
import { runTool, type ToolUser } from "../lib/assistantTools.ts";
import { setMediaBudget } from "../lib/media.ts";
import { approveRevision, createBrand, createEntry, type Actor } from "../lib/brands.ts";
import type { MediaProvider, RemoteState } from "../lib/mediaProvider.ts";
import type { ObjectStore } from "../lib/storage.ts";
import { answerWhatsApp } from "../lib/waAnswer.ts";
import { deliverWaMedia, forgetPhoto, hasWaMedia, madeReply, makeMedia, mediaContext, recentPhoto, rememberPhoto, type MediaTurn, type WaSend } from "../lib/waMedia.ts";
import { linkByCode, newLinkCode, unlink } from "../lib/whatsapp.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 1, 2, 3, 4]);
const PN = "6281234567890@s.whatsapp.net";
const GROUP = "120363000000000001@g.us";
const BASE = "https://office.example.com";

function seed(o: { agency?: "NRT" | "WPB" | "ALL"; has?: (endpoint: string) => boolean } = {}) {
  const db = openDb(":memory:");
  const agency = o.agency ?? "NRT";
  const id = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Ana', 'ana@t.id', 'x', ?, 'staff')").run(agency).lastInsertRowid);
  const user: ToolUser = { id, name: "Ana", agency };
  linkByCode(db, newLinkCode(db, id).slice(5), PN, null);
  const objects = new Map<string, Uint8Array>();
  const store = { presignGet: async (key: string) => `https://bucket.test/${key}`, put: async (key: string, b: Uint8Array) => void objects.set(key, b) } as unknown as ObjectStore;
  const sent: { endpoint: string; input: Record<string, unknown> }[] = [];
  const s = { state: { state: "queued" } as RemoteState };
  let n = 0;
  const provider: MediaProvider = {
    has: o.has ?? (() => true),
    estimate: async () => 0.05,
    async submit(endpoint, input) { sent.push({ endpoint, input }); const u = `q/r${++n}`; return { requestId: u, statusUrl: u, responseUrl: u, cancelUrl: u }; },
    status: async () => s.state,
    result: async (url) => url,
    cancel: async () => true,
    download: async () => ({ bytes: PNG, mime: "image/png" }),
  };
  const turn = (group: string | null = null, photo: MediaTurn["photo"] = null): MediaTurn => {
    const t = startTurn(db, { user, scope: { kind: "umum" }, chatId: null, text: "x" });
    assert.ok(t.ok);
    return { chatId: t.chatId, group, photo, request: "buatkan poster kopi", chat: { kind: "umum", brandId: null, brandRead: null }, made: [] };
  };
  const make = (t: MediaTurn, input: Record<string, unknown>) => makeMedia(db, { store, provider }, user, t, { prompt: "a poster of iced coffee", media: "gambar", ...input });
  const out: { jid: string; text: string; mention: string | null; media: { kind: string; url: string } | null }[] = [];
  const send: WaSend = async (jid, m) => { out.push({ jid, ...m }); return true; };
  const tick = (via: WaSend | null = send) => {
    db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
    return deliverWaMedia(db, store, provider, via, BASE);
  };
  const status = (job: number) => db.prepare("SELECT status FROM wa_media WHERE job_id=?").pluck().get(job);
  return { db, user, store, provider, objects, sent, s, turn, make, out, tick, status };
}

test("media WA: gambar langsung dibuat di ruang Umum, dikirim sekali ke chat peminta setelah selesai", async () => {
  const x = seed();
  const t = x.turn();
  const r = await x.make(t, {});
  assert.equal(r.error, false, r.text);
  assert.match(r.text, /Gambar nomor 1 sedang dibuat.*Umum Studio Narta.*di chat ini.*Rp/);
  assert.deepEqual(x.sent[0], { endpoint: "gemini-nano-banana-3", input: { prompt: "a poster of iced coffee", aspectRatio: "1:1", imageSize: "1K" } });
  assert.match(mediaContext(x.db, t.chatId, null), /nomor 1 \(gambar, masih diproses\)/);
  await x.tick();
  assert.equal(x.out.length, 0, "belum selesai: tidak ada yang dikirim");
  x.s.state = { state: "done" };
  await x.tick(null);
  assert.equal(x.status(1), "menunggu", "WhatsApp putus: hasil disimpan, pengiriman menunggu");
  await x.tick();
  await x.tick();
  assert.equal(x.out.length, 1);
  assert.equal(x.out[0].jid, PN);
  assert.equal(x.out[0].text, "Gambar nomor 1: buatkan poster kopi");
  assert.match(x.out[0].media!.url, /^https:\/\/bucket\.test\/projects\//);
  assert.equal(hasWaMedia(x.db), false);
  assert.match(mediaContext(x.db, t.chatId, null), /selesai, bisa diubah/);
});

test("media WA: hasil dari grup dikirim ke grup dengan tag peminta; kegagalan dan tautan hanya ke chat pribadi", async () => {
  const x = seed();
  const t = x.turn(GROUP);
  const r = await x.make(t, {});
  assert.match(r.text, /di grup ini/);
  assert.doesNotMatch(r.text, /Rp/);
  assert.match(madeReply(t), /Gambar nomor 1 sedang dibuat.*di sini/);
  x.s.state = { state: "done" };
  await x.tick();
  assert.deepEqual(x.out.map((m) => [m.jid, m.text, m.mention]), [[GROUP, "@6281234567890 Gambar nomor 1: buatkan poster kopi", PN]]);

  await x.make(t, {});
  x.s.state = { state: "failed", error: "Kunci API ditolak." };
  await x.tick();
  assert.deepEqual([x.out[1].jid, x.out[1].mention], [PN, null]);
  x.s.state = { state: "done" };
  await x.make(t, {});
  const to: string[] = [];
  for (let i = 0; i < 4; i++) await x.tick(async (jid, m) => { to.push(jid); return m.media === null; });
  assert.deepEqual(to, [GROUP, GROUP, GROUP, PN], "file gagal dikirim ke grup: tautan web ke chat pribadi");
  await x.make({ ...t, made: [] }, {});
  unlink(x.db, x.user.id);
  await x.tick();
  assert.equal(x.status(4), "batal", "nomor diputus: tidak ada yang masuk grup");
});

test("media WA: ubah gambar hanya dari percakapan yang sama, dan setelah selesai", async () => {
  const x = seed();
  const t = x.turn();
  await x.make(t, {});
  assert.match((await x.make(t, { ubah_nomor: 1 })).text, /masih diproses/);
  x.s.state = { state: "done" };
  await x.tick();
  assert.match((await x.make(x.turn(), { ubah_nomor: 1 })).text, /bukan gambar yang bisa diubah di percakapan ini/, "percakapan lain");
  const r = await x.make(t, { ubah_nomor: 1, prompt: "make the text smaller" });
  assert.equal(r.error, false, r.text);
  const input = x.sent.at(-1)!.input;
  assert.match(String(input.sourceUrl), /bucket\.test/);
  assert.equal(input.aspectRatio, undefined, "rasio mengikuti gambar asal");
  const v = await x.make(t, { ubah_nomor: 1, media: "video", durasi: 10 });
  assert.equal(v.error, false, v.text);
  assert.equal(x.sent.at(-1)!.endpoint, "bytedance/seedance-2.5/image-to-video");
  assert.equal(x.sent.at(-1)!.input.duration, 10);
  assert.match((await x.make(t, {})).text, /Maksimal 3 hasil per pesan/);
});

test("media WA: foto pengguna jadi acuan, diunggah sekali per proyek, dan kedaluwarsa", async () => {
  const x = seed();
  assert.equal(rememberPhoto(x.user.id, null, new Uint8Array(32)), null, "bukan gambar");
  assert.match((await x.make(x.turn(), { pakai_foto: true })).text, /Tidak ada foto/);
  const photo = rememberPhoto(x.user.id, null, PNG, 1000)!;
  assert.equal(recentPhoto(x.user.id, "g@g.us", 1000), null, "foto chat pribadi tidak terbawa ke grup");
  assert.equal(recentPhoto(x.user.id, null, 1000 + 31 * 60_000), null);
  const t = x.turn(null, photo);
  assert.match(mediaContext(x.db, t.chatId, photo), /pakai_foto/);
  for (let i = 0; i < 2; i++) assert.equal((await x.make(t, { pakai_foto: true })).error, false);
  assert.equal(x.objects.size, 1);
  assert.equal(x.sent[0].endpoint, "gemini-nano-banana-3");
  assert.equal(x.sent[0].input.sourceUrl, x.sent[1].input.sourceUrl);
  forgetPhoto(x.user.id, null);
});

test("media WA: akses proyek, divisi, anggaran, dan model yang belum aktif", async () => {
  const x = seed();
  const client = Number(x.db.prepare("INSERT INTO clients (name) VALUES ('K')").run().lastInsertRowid);
  const wpb = createProject(x.db, { agency: "WPB", clientId: client, title: "Kafe", kind: "proyek", year: 2026 });
  const nrt = createProject(x.db, { agency: "NRT", clientId: client, title: "SMM Kopi", kind: "retainer", year: 2026 });
  assert.match((await x.make(x.turn(), { kode_proyek: wpb.code })).text, /tidak ditemukan/);
  assert.match((await x.make(x.turn(), { kode_proyek: nrt.code })).text, /SMM Kopi/);
  assert.match((await x.make(x.turn(), { divisi: "WPB" })).text, /Umum Studio Narta/, "staf tidak bisa menyimpan ke divisi lain");
  assert.match((await makeMedia(x.db, { store: null, provider: null }, x.user, x.turn(), {})).text, /belum aktif/);
  assert.match((await x.make(x.turn(), { media: "video", durasi: 30 })).text, /5 atau 10 detik/);
  setMediaBudget(x.db, "1", x.user.id);
  x.db.prepare("UPDATE media_jobs SET est_usd=1").run();
  const over = await x.make(x.turn(), {});
  assert.equal(over.error, true);
  assert.match(over.text, /anggaran media/);
  assert.equal(x.sent.length, 2);

  const admin = seed({ agency: "ALL", has: (e) => e.startsWith("gemini") });
  assert.match((await admin.make(admin.turn(), {})).text, /Umum Studio Narta/);
  assert.match((await admin.make(admin.turn(), { divisi: "WPB" })).text, /Umum WP Build/);
  assert.match((await admin.make(admin.turn(), { media: "video" })).text, /video belum aktif/);
});

test("media WA: gagal dibuat diberitahukan; nomor diputus atau pindah divisi tidak menerima apa pun", async () => {
  const x = seed();
  await x.make(x.turn(), {});
  x.s.state = { state: "failed", error: "Ditolak filter keamanan." };
  await x.tick();
  assert.deepEqual(x.out.map((m) => [m.text, m.media]), [["Gambar nomor 1 gagal dibuat: Ditolak filter keamanan.", null]]);
  x.s.state = { state: "done" };
  await x.make(x.turn(), {});
  x.db.prepare("UPDATE users SET agency='WPB' WHERE id=?").run(x.user.id);
  await x.tick();
  assert.equal(x.status(2), "batal");
  x.db.prepare("UPDATE users SET agency='NRT' WHERE id=?").run(x.user.id);
  await x.make(x.turn(), {});
  unlink(x.db, x.user.id);
  await x.tick();
  assert.equal(x.status(3), "batal");
  assert.equal(x.out.length, 1);
});

test("media WA: file yang gagal dikirim dicoba lagi, lalu diganti tautan, lalu berhenti", async () => {
  const x = seed();
  await x.make(x.turn(), {});
  x.s.state = { state: "done" };
  const tried: string[] = [];
  const failing: WaSend = async (_jid, m) => { tried.push(m.media ? "file" : m.text); return false; };
  for (let i = 0; i < 9; i++) await x.tick(failing);
  assert.deepEqual(tried.slice(0, 4).map((v) => v.replace(/projects\/\d+/, "projects/N")), ["file", "file", "file", "Gambar nomor 1 selesai, tetapi file-nya gagal dikirim ke WhatsApp. Buka di web: https://office.example.com/projects/N/generate#g1"]);
  assert.equal(tried.length, 7);
  assert.equal(x.status(1), "gagal");
});

test("media WA: siapkan_draf jenis media ditolak; foto tanpa teks dijawab; foto nomor asing tidak diambil", async () => {
  const x = seed();
  const p = createProject(x.db, { agency: "NRT", clientId: Number(x.db.prepare("INSERT INTO clients (name) VALUES ('K')").run().lastInsertRowid), title: "A", kind: "retainer", year: 2026 });
  const t = x.turn();
  const r = runTool(x.db, x.user, { kind: "umum", chatId: t.chatId, messageId: 1, projectId: null, whatsapp: true }, "siapkan_draf", { jenis: "media", kode_proyek: p.code, media: "gambar", prompt: "a poster of coffee" }, "2026-12-26");
  assert.match(r.text, /buat_media/);
  let fetched = 0;
  const file = { name: null, kind: "image" as const, fetch: async () => { fetched++; return PNG; } };
  assert.equal(await answerWhatsApp(x.db, { jid: "6289@s.whatsapp.net", alt: null, text: null, file }), null);
  assert.equal(fetched, 0);
  assert.match((await answerWhatsApp(x.db, { jid: PN, alt: null, text: null, file }))!.text, /Foto diterima.*periksa/);
  assert.ok(recentPhoto(x.user.id, null));
  assert.match((await answerWhatsApp(x.db, { jid: PN, alt: null, text: null, file: { ...file, fetch: async () => null } }))!.text, /tidak dapat dibaca/);
  await answerWhatsApp(x.db, { jid: PN, alt: null, text: "baru" });
  assert.equal(recentPhoto(x.user.id, null), null);
});

test("media WA: proyek ber-brand ditahan sampai Sora membaca brandnya; ruang Umum memakai brand yang sudah dibaca", async () => {
  const x = seed();
  const admin: Actor = { id: x.user.id, agency: "NRT", role: "admin" };
  const brand = (name: string, body: string) => {
    const b = createBrand(x.db, admin, { name, agency: "NRT", clientId: null });
    assert.ok(b.ok);
    const e = createEntry(x.db, admin, b.id, "visual_identity", { title: "Warna", body, sourceKind: "manual", sourceRef: null });
    assert.ok(e.ok, JSON.stringify(e));
    const rev = x.db.prepare("SELECT head_revision_id FROM brand_entries WHERE id=?").pluck().get(e.id) as number;
    assert.ok(approveRevision(x.db, admin, rev).ok);
    return b.id;
  };
  const rob = brand("Robucca", "Hijau botol #0B3D2E."), lain = brand("Kopi Lain", "Merah.");
  const client = Number(x.db.prepare("INSERT INTO clients (name) VALUES ('PT R')").run().lastInsertRowid);
  const p = createProject(x.db, { agency: "NRT", clientId: client, title: "SMM", kind: "retainer", year: 2026 });
  x.db.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(rob, p.id);

  const t = x.turn();
  const first = await x.make(t, { kode_proyek: p.code });
  assert.ok(first.error);
  assert.match(first.text, /memakai brand Robucca[\s\S]*#0B3D2E/);
  // Panggilan kedua di putaran yang sama ditulis sebelum brandnya terbaca.
  const same = await x.make(t, { kode_proyek: p.code });
  assert.ok(same.error);
  assert.doesNotMatch(same.text, /#0B3D2E/, "pengetahuannya tidak dikirim dua kali");
  assert.equal(x.sent.length, 0, "belum ada yang ditagih");
  t.chat.brandFresh = false;
  const r = await x.make(t, { kode_proyek: p.code });
  assert.equal(r.error, false, r.text);
  assert.equal(x.db.prepare("SELECT brand_id FROM media_jobs").pluck().get(), rob);

  // Jawaban yang sudah memakai brand lain tidak boleh mencampurnya.
  const mix = x.turn();
  mix.chat.brandRead = lain;
  assert.match((await x.make(mix, { kode_proyek: p.code })).text, /pesan terpisah/);

  const umum = x.turn();
  umum.chat.brandRead = lain;
  assert.equal((await x.make(umum, {})).error, false);
  assert.equal(x.db.prepare("SELECT brand_id FROM media_jobs ORDER BY id DESC LIMIT 1").pluck().get(), lain);
});
