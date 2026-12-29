import { test } from "node:test";
import assert from "./assertId.ts";
import { createProject, openDb, type DB } from "../lib/db.ts";
import { ReplizError, accountStats, createRepliz, openKey, parseKey, postStats, readKey, sealKey, type ReplizApi } from "../lib/repliz.ts";
import { connectRepliz, disconnectRepliz, pairRows, refreshAllowed, savePairs, socialAccounts, socialPosts, socialStatus, socialTotals, syncAll, syncDue } from "../lib/social.ts";

process.env.SESSION_SECRET = "x".repeat(40);
const NOW = new Date("2026-12-29T08:00:00Z");
const KEY = { access: "akses1", secret: "rahasia1" };
const ALL = { agency: "ALL" } as const, NRT = { agency: "NRT" } as const, WPB = { agency: "WPB" } as const;

type Call = { url: URL; init: RequestInit };
function fake(routes: Record<string, unknown>, calls: Call[] = []): ReplizApi {
  const f = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    const hit = routes[url.pathname];
    const v = typeof hit === "function" ? (hit as (u: URL) => unknown)(url) : hit;
    if (v === undefined) return Response.json({ code: 404, message: "Not found" }, { status: 404 });
    return v instanceof Response ? v.clone() : Response.json(v);
  };
  return createRepliz(KEY, f as typeof fetch, "https://repliz.test");
}
const deny = (status: number) => Response.json({ code: status, message: "no" }, { status });

const IG = { followersCount: 1000, newFollows: 50, unfollows: 10, views: 9000, reach: 4000, totalInteractions: 300, metrics: [{ date: "2026-12-27T07:00:00+0000", reach: 120 }, { date: "2026-12-28T07:00:00+0000", reach: 140 }] };
const ROUTES = {
  "/public/me": { plan: "gold", expiredAt: "2027-01-20T00:00:00.000Z" },
  "/public/account": { docs: [
    { _id: "a1", type: "instagram", name: "Robucca", username: "robucca.id", isConnected: true, token: { access: "JANGAN-DISIMPAN" } },
    { _id: "a2", type: "twitter", name: "Robucca X", username: "robucca", isConnected: false },
  ], hasNextPage: false },
  "/public/account/a1/statistic": IG,
  "/public/content": { docs: [
    { id: "p1", description: "Kopi pagi", type: "reel", medias: [{ type: "video", thumbnail: "https://cdn.test/1.jpg" }], url: "https://instagram.com/p/1", createdAt: "2026-12-20T03:00:00Z" },
    { id: "p2", description: "Promo", type: "image", medias: [{ type: "image", url: "javascript:alert(1)" }], url: "javascript:alert(1)", createdAt: "2026-12-10T03:00:00Z" },
    { id: "p3", description: "Lama", type: "image", medias: [], url: "", createdAt: "2026-10-01T03:00:00Z" },
  ], nextToken: "" },
  "/public/content/p1/statistic": { like: 40, comment: 5, share: 3, saved: 2, views: 900, reach: 700 },
  "/public/content/p2/statistic": { like: 90, comment: 0, share: 0, saved: 0, views: 500, reach: 400 },
};

function seed() {
  const conn = openDb(":memory:");
  const user = Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Dio', 'dio@test.id', 'x', 'ALL', 'admin')").run().lastInsertRowid);
  const client = (name: string, agency: "NRT" | "WPB") => {
    const id = Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(name).lastInsertRowid);
    createProject(conn, { agency, clientId: id, title: name, kind: "proyek", year: 2026 });
    return id;
  };
  return { conn, user, robucca: client("Robucca", "NRT"), villa: client("Villa", "WPB") };
}
const idOf = (conn: DB, name: string) => pairRows(conn).find((r) => r.name === name)!.id;
async function paired(routes: Record<string, unknown> = ROUTES) {
  const s = seed();
  await connectRepliz(s.conn, KEY, s.user, fake(routes));
  savePairs(s.conn, [{ id: idOf(s.conn, "Robucca"), pair: String(s.robucca) }]);
  await syncAll(s.conn, fake(routes), { now: NOW });
  return s;
}

test("kunci terenkripsi: tidak terbaca di database, gagal dibuka dengan rahasia lain atau bila diubah", () => {
  const sealed = sealKey(KEY, "a".repeat(32));
  assert.ok(!Buffer.from(sealed, "base64").toString("latin1").includes(KEY.secret));
  assert.deepEqual(openKey(sealed, "a".repeat(32)), KEY);
  assert.equal(openKey(sealed, "b".repeat(32)), null);
  const raw = Buffer.from(sealed, "base64");
  raw[raw.length - 1] ^= 1;
  assert.equal(openKey(raw.toString("base64"), "a".repeat(32)), null);
  assert.deepEqual(parseKey(" akses1 ", "rahasia1\n"), KEY);
  for (const [a, s] of [["", "rahasia1"], ["ak ses1", "rahasia1"], ["akses:1", "rahasia1"], [null, null]]) assert.equal(parseKey(a, s), null);
});

test("menghubungkan: kunci disimpan hanya bila diterima, token platform tidak pernah tersimpan", async () => {
  const { conn, user } = seed();
  const bad = await connectRepliz(conn, KEY, user, fake({ "/public/me": deny(401) }));
  assert.ok(!bad.ok);
  assert.equal(readKey(conn), null);
  const calls: Call[] = [];
  assert.deepEqual(await connectRepliz(conn, KEY, user, fake(ROUTES, calls)), { ok: true, accounts: 2 });
  assert.equal((calls[0].init.headers as Record<string, string>).Authorization, `Basic ${Buffer.from("akses1:rahasia1").toString("base64")}`);
  assert.deepEqual(readKey(conn), KEY);
  assert.equal(socialStatus(conn).plan, "gold");
  const dump = JSON.stringify([conn.prepare("SELECT * FROM social_accounts").all(), conn.prepare("SELECT * FROM settings").all()]);
  assert.ok(!dump.includes("JANGAN-DISIMPAN") && !dump.includes("rahasia1"));
  disconnectRepliz(conn);
  assert.equal(readKey(conn), null);
});

test("hak akses: akun belum dipasangkan tidak terlihat, WP Build tidak melihat apa pun, klien WP Build ditolak", async () => {
  const { conn, user, robucca, villa } = seed();
  await connectRepliz(conn, KEY, user, fake(ROUTES));
  const ig = idOf(conn, "Robucca"), x = idOf(conn, "Robucca X");
  assert.equal(socialAccounts(conn, ALL).length, 0);
  assert.equal(savePairs(conn, [{ id: ig, pair: String(villa) }]), false);
  assert.equal(savePairs(conn, [{ id: ig, pair: "999" }]), false);
  assert.ok(savePairs(conn, [{ id: ig, pair: String(robucca) }, { id: x, pair: "internal" }]));
  assert.deepEqual(socialAccounts(conn, NRT).map((a) => a.client), ["Robucca", null]);
  assert.equal(socialAccounts(conn, WPB).length, 0);
  assert.ok(savePairs(conn, [{ id: x, pair: "" }]));
  assert.equal(socialAccounts(conn, NRT).length, 1);
  conn.prepare("DELETE FROM projects WHERE client_id=?").run(robucca);
  conn.prepare("DELETE FROM clients WHERE id=?").run(robucca);
  assert.equal(socialAccounts(conn, ALL).length, 0);
});

test("pengambilan: ringkasan, angka harian, dan konten 30 hari", async () => {
  const { conn } = await paired();
  assert.equal(socialStatus(conn).error, null);
  const [a] = socialAccounts(conn, NRT, "2026-12-29");
  assert.deepEqual(a.stats, { followers: 1000, gained: 40, views: 9000, reach: 4000, interactions: 300 });
  assert.equal(a.metric, "reach");
  assert.deepEqual(a.days, [{ date: "2026-12-27", value: 120 }, { date: "2026-12-28", value: 140 }]);
  assert.deepEqual(socialTotals(conn, [a], NOW), { followers: 1000, gained: 40, views: 9000, interactions: 300, posts: 2 });
  const by = (s: "interaksi" | "tayangan" | "terbaru") => socialPosts(conn, [a.id], s, 20, NOW).map((p) => p.caption);
  assert.deepEqual(by("interaksi"), ["Promo", "Kopi pagi"]);
  assert.deepEqual(by("tayangan"), ["Kopi pagi", "Promo"]);
  assert.deepEqual(by("terbaru"), ["Kopi pagi", "Promo"]);
  const promo = socialPosts(conn, [a.id], "interaksi", 1, NOW)[0];
  assert.equal(promo.url, null);
  assert.equal(promo.thumbnail, null);
  // Akun X tidak punya insight di Repliz dan tidak pernah diminta (pengambilannya memakan kredit).
  const calls: Call[] = [];
  savePairs(conn, [{ id: idOf(conn, "Robucca X"), pair: "internal" }]);
  await syncAll(conn, fake(ROUTES, calls), { now: NOW });
  assert.ok(!calls.some((c) => c.url.href.includes("a2")));
});

test("pengambilan ulang: angka kosong tidak menghapus riwayat, konten yang dihapus hilang dari daftar", async () => {
  const { conn } = await paired();
  await syncAll(conn, fake({
    ...ROUTES,
    "/public/account/a1/statistic": { ...IG, metrics: [{ date: "2026-12-28", reach: null }, { date: "2026-12-29", reach: 10 }] },
    "/public/content": { docs: [ROUTES["/public/content"].docs[0]], nextToken: "" },
  }), { now: NOW });
  const [a] = socialAccounts(conn, NRT, "2026-12-29");
  assert.deepEqual(a.days.map((d) => d.value), [120, 140, 10]);
  assert.equal(socialPosts(conn, [a.id], "terbaru", 20, NOW).length, 1);
});

test("paket tanpa insight konten: angka akun tetap masuk dan alasannya dicatat", async () => {
  const { conn } = await paired({ ...ROUTES, "/public/content": deny(403) });
  const [a] = socialAccounts(conn, NRT, "2026-12-29");
  assert.equal(a.stats?.followers, 1000);
  assert.equal(a.statsError, null);
  assert.equal(a.postsError, "Paket Repliz saat ini tidak mencakup fitur ini.");
  assert.equal(socialStatus(conn).error, null);
});

test("kunci dicabut di Repliz: galat terlihat, data lama tetap ada, dicoba lagi pada jam berikutnya", async () => {
  const { conn } = await paired();
  const later = new Date(NOW.getTime() + 7 * 3600_000);
  assert.equal(syncDue(conn, NOW), false);
  assert.equal(syncDue(conn, later), true);
  assert.equal(refreshAllowed(conn, new Date(NOW.getTime() + 60_000)), false);
  await syncAll(conn, fake({ "/public/me": deny(401) }), { now: later });
  assert.equal(socialStatus(conn).error, "Kunci API Repliz ditolak.");
  assert.equal(syncDue(conn, later), true);
  assert.ok(refreshAllowed(conn, later));
  assert.equal(socialAccounts(conn, NRT, "2026-12-29")[0].stats?.followers, 1000);
});

test("akun yang hilang dari Repliz tidak lagi ditampilkan, dan kembali dengan pasangannya bila muncul lagi", async () => {
  const { conn } = await paired();
  await syncAll(conn, fake({ ...ROUTES, "/public/account": { docs: [], hasNextPage: false } }), { now: NOW });
  assert.equal(socialAccounts(conn, NRT).length, 0);
  await syncAll(conn, fake(ROUTES), { now: NOW });
  assert.equal(socialAccounts(conn, NRT)[0].client, "Robucca");
});

test("angka per platform: yang tidak diberikan tetap null, bukan nol", () => {
  assert.deepEqual(accountStats("facebook", { followersCount: 10, summary: null, metrics: [] }).stats, { followers: 10, gained: null, views: null, reach: null, interactions: null });
  const tt = accountStats("tiktok", { followersCount: 500, metrics: [
    { date: "2026-12-26", videoViews: 100, likes: 5, comments: 1, shares: 0, dailyNewFollowers: 4, dailyLostFollowers: 1, dailyTotalFollowers: 497, uniqueVideoViews: 80 },
    { date: "2026-12-27", videoViews: 200, likes: 6, comments: 0, shares: 2, dailyNewFollowers: 3, dailyLostFollowers: 0, dailyTotalFollowers: 500, uniqueVideoViews: 90 },
  ] });
  assert.deepEqual(tt.stats, { followers: 500, gained: 6, views: 300, reach: null, interactions: 14 });
  assert.equal(accountStats("youtube", { subscribersCount: 7, summary: { views: 9, likes: 1, comments: 2, shares: 3, subscribersGained: 5, subscribersLost: 6 } }).stats.gained, -1);
  assert.deepEqual(accountStats("threads", { followersCount: 3, likes: 1, replies: 1, reposts: 0, quotes: 0, views: { total: 50, graphs: [{ date: "2026-12-27", value: 50 }] } }).days.map((d) => d.views), [50]);
  assert.equal(accountStats("linkedin", { summary: { impressions: 5, likes: 1, comments: 0, shares: 0, engagement: 0.2 } }).stats.interactions, 1);
  assert.equal(accountStats("twitter", { followersCount: 5 }).days.length, 0);
  assert.deepEqual(postStats("facebook", { like: 1, comment: 2, share: 3, insight: null }), { views: null, reach: null, likes: 1, comments: 2, shares: 3, saves: null, interactions: 6 });
  assert.equal(postStats("tiktok", { like: 1, comment: 1, share: 1, favourite: 1, views: 10 }).interactions, 4);
  assert.equal(postStats("youtube", {}).interactions, null);
});

test("gangguan sesaat diulang sekali, lalu menyerah dengan pesan jelas", async () => {
  let n = 0;
  const once = fake({ "/public/me": () => (n++ === 0 ? deny(503) : { plan: "free" }) });
  assert.equal((await once.me()).plan, "free");
  assert.equal(n, 2);
  await assert.rejects(fake({ "/public/me": new Response("<html>", { status: 200 }) }).me(), ReplizError);
});

test("paket Premium: insight akun diambil, insight konten tidak diminta sama sekali", async () => {
  const { conn } = await paired();
  const calls: Call[] = [];
  await syncAll(conn, fake({ ...ROUTES, "/public/me": { plan: "premium", expiredAt: null } }, calls), { now: NOW });
  assert.ok(calls.some((c) => c.url.pathname === "/public/account/a1/statistic"));
  assert.ok(!calls.some((c) => c.url.pathname.startsWith("/public/content")));
  const [a] = socialAccounts(conn, NRT, "2026-12-29");
  assert.equal(a.postsError, null);
  assert.equal(a.stats?.views, 9000);
});
