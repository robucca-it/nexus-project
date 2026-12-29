import crypto from "node:crypto";
import { test } from "node:test";
import sharp from "sharp";
import assert from "./assertId.ts";
import { createProject, openDb, setSetting, type DB } from "../lib/db.ts";
import { savePush, type PushPayload } from "../lib/push.ts";
import { createRepliz, storeKey } from "../lib/repliz.ts";
import { socialAccounts } from "../lib/social.ts";
import { accountsFor, cancelPost, latestSchedules, planPost, postText, publishAt, runSchedules, scheduleBoard, schedulePost, sharedMedia } from "../lib/socialSchedule.ts";
import type { ObjectStore } from "../lib/storage.ts";

process.env.SESSION_SECRET = "x".repeat(40);
const NOW = new Date("2026-12-29T08:00:00Z"); // 15.00 WIB
const at = (min: number) => new Date(NOW.getTime() + min * 60_000);
const KEY = { access: "akses1", secret: "rahasia1" };
type Doc = { _id: string; status: string; description: string; scheduleAt: string; accountId: string; postUrl?: string; errorMessage?: string };

/** Repliz tiruan yang menyimpan jadwalnya. `post` mengganti jawaban POST: "hilang" = tersimpan tetapi jawabannya putus. */
function fakeRepliz() {
  const s = { docs: [] as Doc[], posts: 0, bodies: [] as Record<string, unknown>[], post: "ok" as "ok" | "hilang" | "putus" | number, down: false };
  const f = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const id = url.pathname.split("/")[3];
    if (s.down) throw new Error("putus");
    if (init.method === "POST") {
      s.posts++;
      const b = JSON.parse(String(init.body));
      s.bodies.push(b);
      if (s.post === "putus") throw new Error("putus");
      if (typeof s.post === "number") return Response.json({ message: "tidak bisa" }, { status: s.post });
      s.docs.push({ _id: `s${s.docs.length + 1}`, status: "pending", description: b.description, scheduleAt: b.scheduleAt, accountId: b.accountId });
      if (s.post === "hilang") throw new Error("putus");
      return Response.json({ scheduleId: s.docs.at(-1)!._id });
    }
    if (!id) return Response.json({ docs: s.docs.filter((d) => d.accountId === url.searchParams.get("accountIds[]") && d.scheduleAt >= url.searchParams.get("fromDate")! && d.scheduleAt <= url.searchParams.get("toDate")!) });
    const doc = s.docs.find((d) => d._id === id);
    if (!doc) return Response.json({ message: "schedule not found" }, { status: 404 });
    if (init.method === "DELETE") s.docs.splice(s.docs.indexOf(doc), 1);
    return Response.json(doc);
  };
  return { s, api: createRepliz(KEY, f as typeof fetch, "https://repliz.test") };
}

const png = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 0.5 } } }).png().toBuffer();

async function setup(o: { platform?: string; sizes?: [number, number][]; plan?: string } = {}) {
  const conn = openDb(":memory:");
  const user = (name: string, agency: string, role: string) => Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, ?)").run(name, `${name}@test.id`, agency, role).lastInsertRowid);
  const admin = { id: user("a", "ALL", "admin"), agency: "ALL", role: "admin" } as const;
  const staff = { id: user("n", "NRT", "staff"), agency: "NRT", role: "staff" } as const;
  const client = (name: string) => Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(name).lastInsertRowid);
  const c = client("Robucca"), other = client("Kedai");
  const p = createProject(conn, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const account = (id: string, platform: string, clientId: number) => Number(conn.prepare("INSERT INTO social_accounts (repliz_id, platform, name, client_id) VALUES (?, ?, ?, ?)").run(id, platform, id, clientId).lastInsertRowid);
  const ig = account("ig", "instagram", c), tt = account("tt", "tiktok", c), foreign = account("lain", "instagram", other);
  storeKey(conn, KEY, admin.id);
  setSetting(conn, "repliz_plan", o.plan ?? "gold");
  const objects = new Map<string, Uint8Array>();
  const store = {
    get: async (k: string) => objects.get(k) ?? null, put: async (k: string, b: Uint8Array) => void objects.set(k, b), remove: async (k: string) => void objects.delete(k),
    head: async (k: string) => (objects.has(k) ? { size: objects.get(k)!.length } : null),
  } as unknown as ObjectStore;
  const content = Number(conn.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, caption, hashtags, status) VALUES (?, '2026-12-30', ?, 'Kopi pagi', 'Halo\r\nkopi', '#kopi #malang', 'disetujui')").run(p.id, o.platform ?? "Instagram Feed").lastInsertRowid);
  const attach = async (name: string, mime: string, bytes: Uint8Array) => {
    const key = `projects/${p.id}/${objects.size}`;
    objects.set(key, bytes);
    return Number(conn.prepare("INSERT INTO files (project_id, content_id, object_key, name, mime, size_bytes, status) VALUES (?, ?, ?, ?, ?, ?, 'ready')").run(p.id, content, key, name, mime, bytes.length).lastInsertRowid);
  };
  for (const [w, h] of o.sizes ?? [[1080, 1080]]) await attach(`${w}.png`, "image/png", await png(w, h));
  const go = (over: Partial<{ contentId: number; accountId: number; date: string; time: string }> = {}, u: typeof admin | typeof staff = admin, now = NOW) =>
    schedulePost(conn, store, u, { contentId: content, accountId: ig, date: "2026-12-29", time: "15:30", origin: "https://office.test", ...over }, now);
  const row = () => conn.prepare("SELECT * FROM social_schedules ORDER BY id DESC LIMIT 1").get() as Record<string, string | number | null>;
  const status = () => conn.prepare("SELECT status FROM content_items WHERE id=?").pluck().get(content);
  return { conn, admin, staff, p, ig, tt, foreign, store, objects, content, attach, go, row, status, ...fakeRepliz() };
}
const okay = (r: { ok: boolean; error?: string }) => assert.ok(r.ok, r.error);
const refused = (r: { ok: boolean; error?: string }, re: RegExp) => { assert.ok(!r.ok); assert.match(r.error!, re); };

test("teks tayang sama dengan yang disetujui klien, tanpa beda jenis baris baru", () => {
  assert.equal(postText({ caption: "Halo\r\nkopi ", hashtags: "#kopi  #Kopi #malang" }), "Halo\nkopi\n\n#kopi #malang");
  assert.equal(postText({ caption: null, hashtags: null }), "");
  assert.equal(publishAt("2026-12-30", "06:30"), "2026-12-29T23:30:00.000Z");
  for (const [d, t] of [["2026-02-30", "10:00"], ["2026-12-30", "24:00"], [null, "10:00"], ["2026-12-30", ""]]) assert.equal(publishAt(d, t), null);
});

test("bentuk unggahan mengikuti platform dan lampiran", () => {
  const f = (mime: string, size = 1000) => ({ id: 1, name: "x", mime, size_bytes: size });
  const img = f("image/png"), vid = f("video/mp4");
  const type = (platform: string, files: ReturnType<typeof f>[], caption = "a") => { const r = planPost({ platform, caption, hashtags: null }, files); return r.ok ? r.type : r.error; };
  assert.equal(type("Instagram Feed", [img]), "image");
  assert.equal(type("Instagram Feed", [img, vid]), "album");
  assert.equal(type("Instagram Feed", [vid]), "video");
  assert.equal(type("Instagram Reels", [vid]), "reel");
  assert.equal(type("Instagram Story", [img]), "story");
  assert.equal(type("TikTok", [img, img]), "album");
  assert.match(type("Instagram Reels", [img]), /satu video/);
  assert.match(type("Instagram Story", [img, img]), /satu gambar atau video/);
  assert.match(type("TikTok", [img, vid]), /tanpa video/);
  assert.match(type("Instagram Feed", []), /Lampirkan/);
  assert.match(type("Instagram Feed", [f("application/pdf")]), /tidak dapat diunggah/);
  assert.match(type("Instagram Story", [f("video/mp4", 101 * 1024 * 1024)]), /100 MB/);
  assert.match(type("Instagram Feed", [img], "a".repeat(2201)), /2201 karakter/);
  assert.match(type("Instagram Feed", [img], "#a1 ".repeat(31)), /maksimal 30/);
});

test("menjadwalkan: hanya admin, konten disetujui, akun milik klien proyek, dan jam yang masuk akal", async () => {
  const t = await setup();
  refused(await t.go({}, t.staff), /Hanya admin/);
  refused(await schedulePost(t.conn, t.store, { id: 9, agency: "WPB", role: "admin" }, { contentId: t.content, accountId: t.ig, date: "2026-12-29", time: "15:30", origin: "" }, NOW), /Hanya admin/);
  refused(await t.go({ accountId: t.foreign }), /tidak tersedia/);
  refused(await t.go({ accountId: t.tt }), /tidak tersedia/);
  refused(await t.go({ time: "15:09" }), /10 menit/);
  refused(await t.go({ time: "" }), /tanggal dan jam/);
  t.conn.prepare("UPDATE content_items SET status='review_klien'").run();
  refused(await t.go(), /belum disetujui/);
  t.conn.prepare("UPDATE content_items SET status='disetujui'").run();
  t.conn.prepare("UPDATE social_accounts SET connected=0 WHERE id=?").run(t.ig);
  refused(await t.go(), /terputus/);
  assert.equal(t.conn.prepare("SELECT COUNT(*) FROM social_schedules").pluck().get(), 0);
  assert.deepEqual(accountsFor(socialAccounts(t.conn, t.staff), 1, "TikTok").map((a) => a.id), [t.tt]);
  const std = await setup({ plan: "standard" });
  refused(await std.go(), /Premium atau Gold/);
});

test("gambar disalin sebagai JPEG; rasio di luar batas Instagram ditolak tanpa meninggalkan salinan", async () => {
  const t = await setup({ sizes: [[2000, 2000], [1080, 1350]] });
  okay(await t.go());
  const media = JSON.parse(String(t.row().media)) as { key: string }[];
  assert.equal(media.length, 2);
  const meta = await sharp(t.objects.get(media[0].key)!).metadata();
  assert.deepEqual([meta.format, meta.width, meta.hasAlpha], ["jpeg", 1440, false]);
  refused(await t.go(), /sudah dijadwalkan/);

  const tall = await setup({ sizes: [[1080, 1080], [1080, 1920]] });
  refused(await tall.go(), /Rasio/);
  assert.deepEqual([...tall.objects.keys()].filter((k) => k.startsWith("social/")), []);
});

test("alur lengkap: dititipkan menjelang jam tayang, tautan visual hidup sementara, lalu terbit", async () => {
  const t = await setup();
  okay(await t.go());
  assert.deepEqual(t.conn.prepare("SELECT publish_date, publish_time FROM content_items").get(), { publish_date: "2026-12-29", publish_time: "15:30" });
  const token = String(t.row().token);
  await runSchedules(t.conn, t.store, t.api, at(20));
  assert.equal(t.s.posts, 0);
  assert.equal(sharedMedia(t.conn, token, "1.jpg"), null);

  await runSchedules(t.conn, t.store, t.api, at(26));
  assert.equal(t.row().status, "dikirim");
  assert.deepEqual(t.s.bodies[0], {
    title: "", topic: "", accountId: "ig", type: "image", description: "Halo\nkopi\n\n#kopi #malang", scheduleAt: "2026-12-29T08:30:00.000Z",
    medias: [{ type: "image", url: `https://office.test/api/unggahan/${token}/1.jpg` }], replies: [],
  });
  assert.equal(sharedMedia(t.conn, token, "1.jpg")?.mime, "image/jpeg");
  for (const f of ["2.jpg", "1.mp4", "0.jpg", "../1.jpg"]) assert.equal(sharedMedia(t.conn, token, f), null);
  assert.equal(sharedMedia(t.conn, "0".repeat(32), "1.jpg"), null);

  await runSchedules(t.conn, t.store, t.api, at(31));
  assert.equal(t.row().status, "dikirim");
  Object.assign(t.s.docs[0], { status: "success", postUrl: "https://instagram.com/p/1" });
  await runSchedules(t.conn, t.store, t.api, at(32));
  assert.deepEqual([t.row().status, t.row().post_url, t.status(), t.s.posts], ["terbit", "https://instagram.com/p/1", "terbit", 1]);
  assert.equal(sharedMedia(t.conn, token, "1.jpg"), null);
  assert.deepEqual([...t.objects.keys()].filter((k) => k.startsWith("social/")), []);
  assert.equal(scheduleBoard(t.conn, [t.ig], at(40)).length, 1);
  assert.equal(scheduleBoard(t.conn, [t.tt], at(40)).length, 0);
});

test("jadwal dari sebelum ada kolom jam tetap berjalan", async () => {
  const t = await setup();
  okay(await t.go());
  const file = t.conn.prepare("SELECT id FROM files").pluck().get();
  const old = crypto.createHash("sha256").update(JSON.stringify(["Instagram Feed", "Halo\nkopi\n\n#kopi #malang", [file], "2026-12-29"])).digest("hex");
  t.conn.prepare("UPDATE content_items SET publish_time=NULL").run();
  t.conn.prepare("UPDATE social_schedules SET fingerprint=?").run(old);
  await runSchedules(t.conn, t.store, t.api, at(26));
  assert.equal(t.row().status, "dikirim");
});

test("konten yang berubah setelah dijadwalkan tidak pernah tayang", async () => {
  const change: ((t: Awaited<ReturnType<typeof setup>>) => unknown)[] = [
    (t) => t.conn.prepare("UPDATE content_items SET caption='lain'").run(),
    (t) => t.conn.prepare("UPDATE content_items SET hashtags='#lain'").run(),
    (t) => t.conn.prepare("UPDATE content_items SET publish_date='2026-12-31'").run(),
    (t) => t.conn.prepare("UPDATE content_items SET publish_time='16:00'").run(),
    (t) => t.conn.prepare("UPDATE content_items SET status='revisi'").run(),
    async (t) => t.attach("baru.png", "image/png", await png(500, 500)),
    (t) => t.conn.prepare("DELETE FROM content_items").run(),
    (t) => t.conn.prepare("UPDATE social_accounts SET client_id=2 WHERE id=?").run(t.ig),
  ];
  for (const edit of change) {
    const t = await setup();
    okay(await t.go());
    await edit(t);
    await runSchedules(t.conn, t.store, t.api, at(26));
    assert.deepEqual([t.row().status, t.s.posts], ["batal", 0]);
    assert.ok(t.row().error);
  }
  // Simpan ulang tanpa perubahan (textarea mengirim CRLF) bukan perubahan.
  const t = await setup();
  okay(await t.go());
  t.conn.prepare("UPDATE content_items SET caption='Halo\nkopi', cta='x'").run();
  assert.equal(latestSchedules(t.conn, [t.content]).get(t.content)?.status, "terjadwal");
  // Halaman langsung menampilkannya batal, dan konten bisa dijadwalkan lagi tanpa menunggu tugas latar.
  t.conn.prepare("UPDATE content_items SET caption='baru'").run();
  assert.equal(latestSchedules(t.conn, [t.content]).get(t.content)?.status, "batal");
  okay(await t.go());
  assert.equal(t.conn.prepare("SELECT COUNT(*) FROM social_schedules WHERE status='terjadwal'").pluck().get(), 1);
});

test("diubah setelah dititipkan: jadwal di Repliz ikut ditarik", async () => {
  const t = await setup();
  okay(await t.go());
  await runSchedules(t.conn, t.store, t.api, at(26));
  t.conn.prepare("UPDATE content_items SET caption='lain'").run();
  await runSchedules(t.conn, t.store, t.api, at(27));
  assert.deepEqual([t.row().status, t.s.docs.length], ["batal", 0]);
});

test("jawaban Repliz yang hilang tidak membuat konten tayang dua kali", async () => {
  const t = await setup();
  okay(await t.go());
  t.s.post = "hilang";
  await runSchedules(t.conn, t.store, t.api, at(26));
  assert.equal(t.row().status, "mengirim");
  await runSchedules(t.conn, t.store, t.api, at(27));
  assert.equal(t.s.posts, 1);
  await runSchedules(t.conn, t.store, t.api, at(29));
  assert.deepEqual([t.row().status, t.row().repliz_id, t.s.posts], ["dikirim", "s1", 1]);
});

test("tidak sampai ke Repliz: dikirim ulang hanya setelah terbukti tidak ada, paling banyak 3 kali", async () => {
  const t = await setup();
  okay(await t.go());
  t.s.post = "putus";
  await runSchedules(t.conn, t.store, t.api, at(26));
  t.s.down = true;
  await runSchedules(t.conn, t.store, t.api, at(29));
  assert.deepEqual([t.row().status, t.s.posts], ["mengirim", 1]);
  t.s.down = false;
  for (let i = 32; i < 50; i += 3) await runSchedules(t.conn, t.store, t.api, at(i));
  assert.deepEqual([t.row().status, t.s.posts], ["gagal", 3]);

  // Unggahan lain di akun dan menit yang sama: meragukan, jadi berhenti.
  const u = await setup();
  okay(await u.go());
  u.s.post = "putus";
  u.s.docs.push({ _id: "asing", status: "pending", description: "lain", scheduleAt: "2026-12-29T08:30:00.000Z", accountId: "ig" });
  await runSchedules(u.conn, u.store, u.api, at(26));
  await runSchedules(u.conn, u.store, u.api, at(29));
  assert.deepEqual([u.row().status, u.s.posts], ["gagal", 1]);
});

test("ditolak, dibatasi, gagal di platform, terlewat, dan tanpa kabar", async () => {
  const run = async (post: number) => { const t = await setup(); okay(await t.go()); t.s.post = post; await runSchedules(t.conn, t.store, t.api, at(26)); return t; };
  const bad = await run(400);
  assert.equal(bad.row().status, "gagal");
  assert.match(String(bad.row().error), /tidak bisa/);
  assert.equal(bad.status(), "disetujui");
  const slow = await run(429);
  assert.deepEqual([slow.row().status, slow.row().attempts], ["terjadwal", 0]);

  const t = await run(200 as never).catch(() => null);
  assert.equal(t?.row().status, "mengirim"); // 200 tanpa scheduleId: tidak jelas, diperiksa dulu

  const err = await setup();
  okay(await err.go());
  await runSchedules(err.conn, err.store, err.api, at(26));
  Object.assign(err.s.docs[0], { status: "error", errorMessage: "Media ditolak" });
  const sent: PushPayload[] = [];
  savePush(err.conn, err.admin.id, { endpoint: "https://web.push.apple.com/x", p256dh: "p", auth: "a" }, "id");
  await runSchedules(err.conn, err.store, err.api, at(32), async (_c, _d, p) => { sent.push(p); return "ok"; });
  assert.deepEqual([err.row().status, err.row().error, sent[0]?.title, sent[0]?.body], ["gagal", "Media ditolak", "Unggahan gagal", "Kopi pagi. Media ditolak"]);

  const late = await setup();
  okay(await late.go());
  await runSchedules(late.conn, late.store, late.api, at(95));
  assert.deepEqual([late.row().status, late.s.posts], ["gagal", 0]);

  const lost = await setup();
  okay(await lost.go());
  await runSchedules(lost.conn, lost.store, lost.api, at(26));
  await runSchedules(lost.conn, lost.store, null, at(30 + 361));
  assert.equal(lost.row().status, "gagal");
});

test("membatalkan: sebelum dan sesudah dititipkan, dan tidak bisa bila sudah tayang", async () => {
  const t = await setup();
  okay(await t.go());
  refused(await cancelPost(t.conn, t.api, t.staff, t.content), /Hanya admin/);
  okay(await cancelPost(t.conn, t.api, t.admin, t.content));
  refused(await cancelPost(t.conn, t.api, t.admin, t.content), /tidak aktif/);
  assert.equal(scheduleBoard(t.conn, [t.ig], at(5)).length, 0);

  okay(await t.go());
  await runSchedules(t.conn, t.store, t.api, at(26));
  okay(await cancelPost(t.conn, t.api, t.admin, t.content));
  assert.equal(t.s.docs.length, 0);

  const done = await setup();
  okay(await done.go());
  await runSchedules(done.conn, done.store, done.api, at(26));
  Object.assign(done.s.docs[0], { status: "success", postUrl: "javascript:alert(1)" });
  refused(await cancelPost(done.conn, done.api, done.admin, done.content), /sudah diproses/);
  assert.deepEqual([done.row().status, done.row().post_url, done.status()], ["terbit", null, "terbit"]);
});

test("video memakai berkas aslinya dan tidak ikut terhapus", async () => {
  const t = await setup({ platform: "Instagram Reels", sizes: [] });
  await t.attach("klip.mov", "video/quicktime", new Uint8Array(10));
  okay(await t.go());
  await runSchedules(t.conn, t.store, t.api, at(26));
  const b = t.s.bodies[0] as { type: string; additionalInfo: unknown; medias: { url: string }[] };
  assert.deepEqual([b.type, b.additionalInfo], ["reel", { isShareToFeed: true }]);
  assert.match(b.medias[0].url, /\/1\.mov$/);
  t.s.docs[0].status = "success";
  await runSchedules(t.conn, t.store, t.api, at(31));
  assert.deepEqual([t.row().status, t.objects.size], ["terbit", 1]);
});
