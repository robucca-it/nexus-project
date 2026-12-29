import { test } from "node:test";
import assert from "./assertId.ts";
import { crossPost } from "../lib/crossPost.ts";
import { crossPlatform, parseCross } from "../lib/content.ts";
import { createProject, openDb } from "../lib/db.ts";
import { bestPosts, bestText, clientAccounts, insertNumbers, performanceBlock, readSocial, socialMonth, strayNumbers } from "../lib/socialInsight.ts";
import { StoreError, createStore, type ObjectStore } from "../lib/storage.ts";

const NOW = new Date("2026-12-29T08:00:00Z");
const ALL = { agency: "ALL" } as const, NRT = { agency: "NRT" } as const, WPB = { agency: "WPB" } as const;

function seed() {
  const conn = openDb(":memory:");
  const user = Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Nadia', 'n@test.id', 'x', 'NRT', 'staff')").run().lastInsertRowid);
  const client = (name: string, agency: "NRT" | "WPB" = "NRT") => {
    const id = Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(name).lastInsertRowid);
    return { id, p: createProject(conn, { agency, clientId: id, title: `SMM ${name}`, kind: "retainer", year: 2026 }) };
  };
  const a = client("Robucca"), b = client("Kebaya");
  const account = (clientId: number | null, platform: string, username: string, stats: object | null = null) =>
    Number(conn.prepare("INSERT INTO social_accounts (repliz_id, platform, name, username, client_id, stats, stats_at) VALUES (?,?,?,?,?,?,?)")
      .run(username + platform, platform, username, username, clientId, stats && JSON.stringify(stats), stats && NOW.toISOString()).lastInsertRowid);
  const day = (acc: number, date: string, followers: number | null, views: number | null, interactions: number | null) =>
    conn.prepare("INSERT INTO social_days (account_id, date, followers, views, interactions) VALUES (?,?,?,?,?)").run(acc, date, followers, views, interactions);
  let n = 0;
  const post = (acc: number, at: string, interactions: number | null, over: { caption?: string; type?: string; views?: number | null; gone?: number } = {}) =>
    conn.prepare("INSERT INTO social_posts (account_id, post_id, type, caption, url, posted_at, views, interactions, stats_at, gone) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .run(acc, `p${++n}`, over.type ?? "image", over.caption ?? `Konten ${n}`, `https://ig.test/p/${n}`, at, over.views === undefined ? 1000 : over.views, interactions, NOW.toISOString(), over.gone ?? 0);
  return { conn, user, a, b, account, day, post };
}

test("angka bulanan: hanya bulan itu (WIB), hari yang kosong disebut, angka yang tidak ada tidak ditulis", () => {
  const s = seed();
  const tt = s.account(s.a.id, "tiktok", "robucca", { followers: 1300, gained: 5, views: 99999, reach: null, interactions: 9 });
  s.day(tt, "2026-11-30", 900, 5000, 50);
  s.day(tt, "2026-12-01", 1000, 1200, 30);
  s.day(tt, "2026-12-28", 1250, 800, null);
  s.post(tt, "2026-11-30T17:30:00Z", 40, { caption: "Tepat lewat\ntengah malam WIB" }); // 1 Desember 00.30 WIB
  s.post(tt, "2026-11-30T16:30:00Z", 999); // masih 30 November
  s.post(tt, "2026-12-10T03:00:00Z", null, { views: null });
  s.post(tt, "2026-12-11T03:00:00Z", 70, { gone: 1 });
  s.account(s.b.id, "instagram", "kebaya", { followers: 7777, gained: null, views: 8888, reach: null, interactions: null });
  const r = socialMonth(s.conn, clientAccounts(s.conn, NRT, s.a.id), "2026-12", NOW)!;
  const text = performanceBlock(r);
  assert.match(text, /^TikTok @robucca\n- Pengikut: 1\.250 per 28 Desember 2026, naik 250 sejak 1 Desember 2026\n- Tayangan akun: 2\.000 \(2 dari 29 hari tercatat\)\n- Interaksi akun: 30 \(1 dari 29 hari tercatat\)\n- Konten terbit: 2, menghasilkan 1\.000 tayangan dan 40 interaksi/);
  assert.match(text, /1\. Tepat lewat tengah malam WIB \(TikTok, 1 Desember 2026\): 1\.000 tayangan dan 40 interaksi\n {3}https:\/\/ig\.test\/p\/1/);
  assert.match(text, /diambil 29 Desember 2026\.$/);
  assert.ok(!/999|7\.777|8\.888|null|NaN/.test(text), text);
  assert.equal(socialMonth(s.conn, clientAccounts(s.conn, NRT, s.a.id), "2026-09", NOW), null);
  assert.equal(socialMonth(s.conn, clientAccounts(s.conn, NRT, s.a.id), "2027-01", NOW), null);
  assert.deepEqual(clientAccounts(s.conn, WPB, s.a.id), []);
});

test("Instagram tanpa tayangan harian: angka 30 hari dipakai hanya bila rentangnya di bulan itu, dan ditulis sebagai 30 hari", () => {
  const s = seed();
  const ig = s.account(s.a.id, "instagram", "robucca.id", { followers: 1000, gained: 4, views: 9000, reach: 4000, interactions: 300 });
  s.day(ig, "2026-12-29", 1000, null, null);
  const acc = clientAccounts(s.conn, ALL, s.a.id);
  assert.match(performanceBlock(socialMonth(s.conn, acc, "2026-12", NOW)!), /- Pengikut: 1\.000 per 29 Desember 2026\n- 30 hari sampai 29 Desember 2026: 9\.000 tayangan dan 300 interaksi/);
  assert.equal(socialMonth(s.conn, acc, "2026-11", NOW), null);
});

test("konten terbaik: dibanding median akunnya sendiri, minimal 5 konten, tanpa story", () => {
  const s = seed();
  const big = s.account(s.a.id, "instagram", "besar"), small = s.account(s.a.id, "tiktok", "kecil"), few = s.account(s.a.id, "facebook", "sedikit");
  for (const [i, v] of [1000, 1010, 1020, 1030, 1100].entries()) s.post(big, `2026-12-0${i + 1}T03:00:00Z`, i === 4 ? 1500 : v, { caption: i === 4 ? "Kecil  40" : `Besar ${i}` });
  for (const [i, v] of [10, 10, 10, 12, 40].entries()) s.post(small, `2026-12-0${i + 1}T03:00:00Z`, v, { caption: `Kecil ${v}` });
  s.post(small, "2026-12-08T03:00:00Z", 9000, { type: "story" });
  s.post(small, "2026-08-01T03:00:00Z", 8000, { caption: "Lama" });
  for (const v of [1, 1, 1, 500]) s.post(few, "2026-12-01T03:00:00Z", v);
  const best = bestPosts(s.conn, NRT, s.a.id, NOW);
  assert.deepEqual(best.map((p) => [p.platform, p.caption, p.ratio]), [["TikTok", "Kecil 40", 4], ["TikTok", "Kecil 12", 1.2]]);
  assert.match(bestText(best)!, /1\. TikTok Gambar, Sabtu.*10\.00 WIB: 1\.000 tayangan dan 40 interaksi, 4 kali konten biasa di akun ini\.\n {3}Caption: Kecil 40/);
  assert.equal(bestText([]), null);
  assert.deepEqual(bestPosts(s.conn, WPB, s.a.id, NOW), []);
  assert.deepEqual(bestPosts(s.conn, NRT, s.b.id, NOW), []);
});

test("klien dengan dua brand: konten terbaik tidak dipakai supaya pengetahuan antarbrand tidak tercampur", () => {
  const s = seed();
  const acc = s.account(s.a.id, "tiktok", "robucca");
  for (const v of [10, 10, 10, 10, 90]) s.post(acc, "2026-12-01T03:00:00Z", v);
  assert.equal(bestPosts(s.conn, NRT, s.a.id, NOW).length, 1);
  const brand = (name: string) => Number(s.conn.prepare("INSERT INTO brands (name, agency, client_id) VALUES (?, 'NRT', ?)").run(name, s.a.id).lastInsertRowid);
  const one = brand("Robucca");
  s.conn.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(one, s.a.p.id);
  assert.equal(bestPosts(s.conn, NRT, s.a.id, NOW).length, 1);
  brand("Kopi lain");
  assert.deepEqual(bestPosts(s.conn, NRT, s.a.id, NOW), []);
});

test("laporan: bagian angka ditulis kode, angka karangan AI ketahuan", () => {
  assert.equal(insertNumbers("Ringkasan\n\nPerforma media sosial\n[ANGKA]\n\nBaik.\n[ANGKA]", "A: 1"), "Ringkasan\n\nPerforma media sosial\nA: 1\n\nBaik.");
  assert.equal(insertNumbers("Ringkasan", "A: 1"), "Ringkasan\n\nPerforma media sosial\nA: 1");
  const facts = '{"period":"2026-12","x":"1.250 pengikut, 2.000 tayangan, naik 12,5%"}';
  assert.deepEqual(strayNumbers("Pengikut 1250 dari 2.000 tayangan pada Desember 2026, 3 konten, naik 12,5%.", facts), []);
  assert.deepEqual(strayNumbers("Naik 25% menjadi 1.300, atau 2 ribu tayangan. Naik 25% lagi.", facts), ["25%", "1.300", "2 ribu"]);
});

test("alat Sora: hak akses, batas brand, dan ringkasan semua akun hanya di chat umum", () => {
  const s = seed();
  const acc = s.account(s.a.id, "tiktok", "robucca", { followers: 1300, gained: 5, views: 500, reach: null, interactions: 9 });
  s.day(acc, "2026-12-28", 1300, 800, 9);
  s.account(s.b.id, "instagram", "kebaya", { followers: 7777, gained: null, views: null, reach: null, interactions: null });
  const umum = { kind: "umum", projectId: null } as const, proyek = { kind: "proyek", projectId: s.a.p.id } as const;
  const read = (u: Parameters<typeof readSocial>[1], chat: Parameters<typeof readSocial>[2], input = {}) => readSocial(s.conn, u, chat, input, NOW);
  assert.match(read(NRT, umum).text, /Robucca \| TikTok @robucca \| pengikut 1\.300 .*\n- |Kebaya \| Instagram @kebaya \| pengikut 7\.777/);
  const one = read(NRT, proyek);
  assert.ok(!one.error);
  assert.match(one.text, /Insight Desember 2026:\nTikTok @robucca/);
  assert.match(one.text, /Data belum cukup/);
  assert.ok(!one.text.includes("kebaya"));
  assert.match(read(NRT, umum, { kode_proyek: s.b.p.code, bulan: "2026-10" }).text, /Belum ada angka tersimpan untuk Oktober 2026/);
  for (const [u, chat, input, re] of [
    [WPB, umum, {}, /tidak punya akses/], [NRT, { kind: "brand", projectId: null, brandId: 1 }, {}, /Isi kode_proyek/],
    [NRT, umum, { kode_proyek: "X" }, /tidak ditemukan/], [NRT, proyek, { bulan: "Desember" }, /YYYY-MM/],
  ] as const) {
    const r = read(u, chat, input);
    assert.ok(r.error);
    assert.match(r.text, re);
  }
  const brand = Number(s.conn.prepare("INSERT INTO brands (name, agency) VALUES ('Kebaya', 'NRT')").run().lastInsertRowid);
  s.conn.prepare("UPDATE projects SET brand_id=? WHERE id=?").run(brand, s.b.p.id);
  assert.match(read(NRT, { ...proyek, brandId: brand + 1 }, { kode_proyek: s.b.p.code }).text, /brand lain/);
});

test("platform kedua: pasangan platform dan pembacaan data rusak", () => {
  assert.equal(crossPlatform("Instagram Reels", []), "TikTok");
  assert.equal(crossPlatform("Instagram Feed", ["image/png"]), "TikTok");
  assert.equal(crossPlatform("TikTok", ["image/png"]), "Instagram Feed");
  assert.equal(crossPlatform("TikTok", ["video/mp4"]), "Instagram Reels");
  assert.equal(crossPlatform("TikTok", []), "Instagram Reels");
  assert.equal(crossPlatform("Instagram Story", []), null);
  for (const x of [null, "", "{", "[]", '{"platform":"toString","caption":"a"}', '{"platform":"TikTok","caption":" "}']) assert.equal(parseCross(x), null);
});

test("konten platform kedua: draf baru dengan salinan visual berurutan; tidak bisa dibuat dua kali", async () => {
  const s = seed();
  const objects = new Map([["projects/1/a", 10], ["projects/1/b", 20]]);
  let broken = false;
  const store = {
    copy: async (from: string, to: string) => { if (broken) throw new StoreError("mati"); const v = objects.get(from); if (v === undefined) return false; objects.set(to, v); return true; },
    head: async (k: string) => (objects.has(k) ? { size: objects.get(k)! } : null), remove: async (k: string) => void objects.delete(k),
  } as unknown as ObjectStore;
  const make = (cross: object) => Number(s.conn.prepare(
    "INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption, hook, status, cross_caption) VALUES (?, '2026-12-30', 'Instagram Reels', 'Produk', 'Kopi pagi', 'Versi IG', 'Lihat ini', 'disetujui', ?)",
  ).run(s.a.p.id, JSON.stringify(cross)).lastInsertRowid);
  const attach = (id: number) => { for (const [k, size] of [["a", 10], ["b", 20]] as const) s.conn.prepare("INSERT OR REPLACE INTO files (project_id, name, object_key, mime, size_bytes, status, content_id) VALUES (?,?,?,'video/mp4',?,'ready',?)").run(s.a.p.id, `${k}.mp4`, `projects/1/${k}`, size, id); };
  const id = make({ platform: "TikTok", caption: "Versi TikTok", hashtags: "#kopi" });
  attach(id);
  const args = { projectId: s.a.p.id, contentId: id, userId: s.user };
  assert.equal((await crossPost(s.conn, store, { ...args, projectId: s.b.p.id })).ok, false);
  const r = await crossPost(s.conn, store, args);
  assert.ok(r.ok);
  assert.equal(r.missing, 0);
  assert.deepEqual(s.conn.prepare("SELECT platform, idea, caption, hashtags, hook, status, publish_date, ai_generated FROM content_items WHERE id=?").get(r.id),
    { platform: "TikTok", idea: "Kopi pagi", caption: "Versi TikTok", hashtags: "#kopi", hook: "Lihat ini", status: "draf", publish_date: "2026-12-30", ai_generated: 1 });
  assert.deepEqual(s.conn.prepare("SELECT name, status FROM files WHERE content_id=? ORDER BY id").all(r.id), [{ name: "a.mp4", status: "ready" }, { name: "b.mp4", status: "ready" }]);
  assert.equal(objects.size, 4);
  assert.equal((await crossPost(s.conn, store, args)).ok, false);

  broken = true;
  const id2 = make({ platform: "TikTok", caption: "Lagi", hashtags: "" });
  attach(id2);
  const bad = await crossPost(s.conn, store, { ...args, contentId: id2 });
  assert.ok(bad.ok);
  assert.equal(bad.missing, 2);
  assert.equal(s.conn.prepare("SELECT COUNT(*) FROM files WHERE content_id=? AND status='ready'").pluck().get(bad.id), 0);
});

test("salin objek: permintaan CopyObject, asal tidak ada, dan galat di dalam jawaban 200", async (t) => {
  const seen: Request[] = [];
  let answer = () => new Response("<CopyObjectResult/>");
  t.mock.method(globalThis, "fetch", async (x: Request) => { seen.push(x); return answer(); });
  const store = createStore({ endpoint: "https://s3.test", bucket: "berkas", accessKeyId: "a", secretAccessKey: "b", region: "auto" });
  assert.equal(await store.copy("projects/1/a", "projects/1/b"), true);
  assert.equal(seen[0].method, "PUT");
  assert.equal(seen[0].url, "https://s3.test/berkas/projects/1/b");
  assert.equal(seen[0].headers.get("x-amz-copy-source"), "/berkas/projects/1/a");
  assert.match(seen[0].headers.get("authorization")!, /x-amz-copy-source/);
  answer = () => new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
  assert.equal(await store.copy("projects/1/a", "projects/1/b"), false);
  answer = () => new Response("<?xml version=\"1.0\"?>\n<Error><Code>InternalError</Code></Error>");
  await assert.rejects(store.copy("projects/1/a", "projects/1/b"), StoreError);
  await assert.rejects(store.copy("../rahasia", "projects/1/b"), StoreError);
});
