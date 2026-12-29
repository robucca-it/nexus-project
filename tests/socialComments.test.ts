import { test } from "node:test";
import assert from "./assertId.ts";
import { createProject, openDb } from "../lib/db.ts";
import { createRepliz, type ReplizApi } from "../lib/repliz.ts";
import { socialAccounts } from "../lib/social.ts";
import { commentStatus, draftItems, listComments, replyLimit, saveDrafts, sendReply, setHandled, syncComments } from "../lib/socialComments.ts";

const T0 = new Date("2026-12-29T08:00:00Z");
const later = (min: number) => new Date(T0.getTime() + min * 60_000);

type Doc = { _id: string; status: string } & Record<string, unknown>;
const doc = (id: string, accountId: string, text: string, over: Record<string, unknown> = {}): Doc => ({
  _id: id, accountId, status: "pending", createdAt: "2026-12-29T07:00:00Z",
  content: { title: "", description: "Kopi pagi di Robucca", url: "https://instagram.com/p/1" },
  comment: { id: `c-${id}`, type: "comment", text, createdAt: "2026-12-29T07:00:00Z", owner: { id: "u1", name: "Rina" } },
  account: { _id: accountId, generatedId: "ig-1", token: { access: "JANGAN-DISIMPAN" } }, ...over,
});

/** Repliz tiruan: menyimpan status dan balasan, dan bisa dibuat gagal sebelum atau sesudah balasan diterima. */
function repliz(docs: Doc[]) {
  const s = { docs, posts: [] as { id: string; text: string }[], lists: [] as string[], fail: null as null | "sebelum" | "sesudah" | number, down: false };
  const f = async (input: unknown, init: RequestInit = {}) => {
    const url = new URL(String(input)), method = init.method ?? "GET";
    const [, , , id, sub] = url.pathname.split("/");
    if (s.down && method === "GET") return Response.json({ message: "no" }, { status: 503 });
    if (!id) {
      s.lists.push(url.search);
      const ids = url.searchParams.getAll("accountIds[]"), page = Number(url.searchParams.get("page"));
      const all = s.docs.filter((d) => d.status === url.searchParams.get("status") && ids.includes(String(d.accountId)));
      return Response.json({ docs: all.slice((page - 1) * 100, page * 100), hasNextPage: all.length > page * 100 });
    }
    const d = s.docs.find((x) => x._id === id);
    if (!d) return Response.json({ message: "no" }, { status: 404 });
    if (sub === "status") { d.status = JSON.parse(String(init.body)).status; return new Response(null, { status: 204 }); }
    if (method === "GET") return Response.json(d);
    if (typeof s.fail === "number") return Response.json({ message: "no" }, { status: s.fail });
    if (s.fail === "sebelum") throw new TypeError("putus");
    s.posts.push({ id, text: JSON.parse(String(init.body)).text });
    d.status = "resolved";
    if (s.fail === "sesudah") throw new TypeError("putus");
    return Response.json({ commentId: "baru" });
  };
  return { s, api: createRepliz({ access: "a", secret: "b" }, f as typeof fetch, "https://repliz.test") as ReplizApi };
}

function seed() {
  const conn = openDb(":memory:");
  const user = (name: string, agency: string) => ({ id: Number(conn.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?,?,'x',?,'staff')").run(name, `${name}@test.id`, agency).lastInsertRowid), agency: agency as "NRT" | "WPB" });
  const client = (name: string) => {
    const id = Number(conn.prepare("INSERT INTO clients (name) VALUES (?)").run(name).lastInsertRowid);
    createProject(conn, { agency: "NRT", clientId: id, title: name, kind: "retainer", year: 2026 });
    return id;
  };
  const account = (rid: string, platform: string, clientId: number | null) => Number(conn.prepare("INSERT INTO social_accounts (repliz_id, platform, name, username, client_id) VALUES (?,?,?,?,?)").run(rid, platform, rid, rid, clientId).lastInsertRowid);
  const robucca = client("Robucca"), kebaya = client("Kebaya");
  account("a1", "instagram", robucca); account("a2", "tiktok", kebaya); account("a3", "instagram", null);
  const nadia = user("nadia", "NRT"), wawan = user("wawan", "WPB");
  const rows = (status: "menunggu" | "selesai" = "menunggu") => listComments(conn, socialAccounts(conn, nadia), status).rows;
  return { conn, nadia, wawan, robucca, kebaya, rows };
}

test("sinkron: hanya akun yang dipasangkan, komentar akun sendiri dilewati, token tidak tersimpan", async () => {
  const x = seed();
  const { s, api } = repliz([
    doc("k1", "a1", "Buka jam berapa?"), doc("k2", "a2", "Cantik!"), doc("k3", "a3", "Akun belum dipasangkan"),
    doc("k4", "a1", "Terima kasih", { comment: { text: "Terima kasih", createdAt: "2026-12-29T07:10:00Z", owner: { id: "ig-1", name: "Robucca" } } }),
    doc("k5", "a1", "x", { content: { description: "", url: "javascript:alert(1)" }, comment: { text: "", createdAt: "2026-12-29T06:00:00Z", owner: {} } }),
  ]);
  await syncComments(x.conn, api, T0);
  assert.deepEqual(x.rows().map((r) => r.body).sort(), ["", "Buka jam berapa?", "Cantik!"]);
  assert.ok(!s.lists.join().includes("a3"));
  assert.equal(x.rows().find((r) => r.body === "")!.post_url, null);
  assert.ok(!JSON.stringify(x.conn.prepare("SELECT * FROM social_comments").all()).includes("JANGAN"));
  assert.deepEqual(listComments(x.conn, socialAccounts(x.conn, x.wawan), "menunggu"), { rows: [], total: 0 });
  assert.equal(commentStatus(x.conn).error, null);
});

test("sinkron: selesai di Repliz ikut tertutup, dibuka kembali ikut terbuka, akun yang dilepas dan kegagalan tidak menutup apa pun", async () => {
  const x = seed();
  const { s, api } = repliz([doc("k1", "a1", "Satu"), doc("k2", "a2", "Dua")]);
  await syncComments(x.conn, api, T0);
  s.docs[0].status = "resolved";
  await syncComments(x.conn, api, later(10));
  assert.deepEqual([x.rows().map((r) => r.body), x.rows("selesai").map((r) => r.body)], [["Dua"], ["Satu"]]);
  s.docs[0].status = "pending";
  await syncComments(x.conn, api, later(20));
  assert.equal(x.rows().length, 2);
  x.conn.prepare("UPDATE social_accounts SET client_id=NULL WHERE repliz_id='a2'").run();
  await syncComments(x.conn, api, later(30));
  x.conn.prepare("UPDATE social_accounts SET client_id=? WHERE repliz_id='a2'").run(x.kebaya);
  assert.equal(x.rows().length, 2);
  s.down = true;
  await syncComments(x.conn, api, later(40));
  assert.equal(x.rows().length, 2);
  assert.ok(commentStatus(x.conn).error);
});

test("lebih banyak komentar daripada yang diambil: yang tidak terlihat tidak dianggap selesai", async () => {
  const x = seed();
  const { s, api } = repliz([doc("lama", "a1", "Lama")]);
  await syncComments(x.conn, api, T0);
  s.docs.unshift(...Array.from({ length: 520 }, (_, i) => doc(`n${i}`, "a1", `Baru ${i}`)));
  await syncComments(x.conn, api, later(10));
  assert.equal(listComments(x.conn, socialAccounts(x.conn, x.nadia), "menunggu").total, 501);
});

test("balasan: terkirim satu kali walau ditekan dua kali, dan hanya oleh yang berhak", async () => {
  const x = seed();
  const { s, api } = repliz([doc("k1", "a1", "Buka jam berapa?")]);
  await syncComments(x.conn, api, T0);
  const { id } = x.rows()[0];
  assert.equal((await sendReply(x.conn, api, x.wawan, id, "Halo", T0)).ok, false);
  assert.equal((await sendReply(x.conn, api, x.nadia, id, "  ", T0)).ok, false);
  assert.equal((await sendReply(x.conn, api, x.nadia, id, "x".repeat(replyLimit("instagram") + 1), T0)).ok, false);
  assert.equal((await sendReply(x.conn, api, x.nadia, id, "😀".repeat(1100), T0)).ok, false); // 4.400 byte
  assert.equal(s.posts.length, 0);
  const both = await Promise.all([sendReply(x.conn, api, x.nadia, id, "Halo, Kak", T0), sendReply(x.conn, api, x.nadia, id, "Halo, Kak", T0)]);
  assert.deepEqual(both.map((r) => r.ok).sort(), [false, true]);
  assert.deepEqual(s.posts, [{ id: "k1", text: "Halo, Kak" }]);
  const done = x.rows("selesai")[0];
  assert.deepEqual([done.reply, done.reply_state, done.handler], ["Halo, Kak", "terkirim", "nadia"]);
  assert.equal((await setHandled(x.conn, api, x.nadia, id, false)).ok, false);
});

test("Repliz tidak menjawab: diperiksa dulu, tidak pernah terkirim dua kali", async () => {
  const x = seed();
  const { s, api } = repliz([doc("k1", "a1", "Satu"), doc("k2", "a1", "Dua"), doc("k3", "a1", "Tiga")]);
  await syncComments(x.conn, api, T0);
  const id = (b: string) => x.rows().find((r) => r.body === b)!.id;

  s.fail = "sesudah"; // diterima Repliz, jawabannya hilang
  assert.deepEqual(await sendReply(x.conn, api, x.nadia, id("Satu"), "A", T0), { ok: true });
  assert.equal(s.posts.length, 1);

  const dua = id("Dua");
  s.down = true; // pemeriksaan pun gagal: hasilnya ragu
  assert.equal((await sendReply(x.conn, api, x.nadia, dua, "B", T0)).ok, false);
  assert.deepEqual([x.rows()[0].reply_state ?? x.rows()[1].reply_state, s.posts.length], ["ragu", 2]);
  s.down = false; s.fail = null;
  const again = await sendReply(x.conn, api, x.nadia, dua, "B", later(1));
  assert.ok(!again.ok && /sudah terkirim/.test(again.error));
  assert.equal(s.posts.length, 2);
  assert.equal(x.rows("selesai").find((r) => r.id === dua)!.reply_state, "terkirim");

  const tiga = id("Tiga");
  s.fail = "sebelum"; // tidak pernah sampai: boleh dikirim ulang, sekali
  assert.equal((await sendReply(x.conn, api, x.nadia, tiga, "C", T0)).ok, false);
  s.fail = null;
  assert.deepEqual(await sendReply(x.conn, api, x.nadia, tiga, "C", later(1)), { ok: true });
  assert.equal(s.posts.length, 3);
});

test("ditolak Repliz: kembali menunggu dengan teksnya tersimpan; komentar yang dihapus ditutup", async () => {
  const x = seed();
  const { s, api } = repliz([doc("k1", "a1", "Satu")]);
  await syncComments(x.conn, api, T0);
  const { id } = x.rows()[0];
  s.fail = 400;
  assert.equal((await sendReply(x.conn, api, x.nadia, id, "Halo", T0)).ok, false);
  const r = x.rows()[0];
  assert.deepEqual([r.draft, r.reply, r.reply_state], ["Halo", null, null]);
  assert.ok(r.error);
  s.docs.length = 0;
  assert.equal((await sendReply(x.conn, api, x.nadia, id, "Halo", later(1))).ok, false);
  assert.deepEqual([x.rows().length, x.rows("selesai")[0].reply_state], [0, null]);
});

test("selesai tanpa balasan dan dibuka kembali: status di Repliz ikut, tidak ada yang terkirim", async () => {
  const x = seed();
  const { s, api } = repliz([doc("k1", "a1", "Satu")]);
  await syncComments(x.conn, api, T0);
  const { id } = x.rows()[0];
  assert.equal((await setHandled(x.conn, api, x.wawan, id, true, T0)).ok, false);
  assert.deepEqual(await setHandled(x.conn, api, x.nadia, id, true, T0), { ok: true });
  assert.deepEqual([s.docs[0].status, x.rows().length], ["resolved", 0]);
  assert.deepEqual(await setHandled(x.conn, api, x.nadia, id, false, T0), { ok: true });
  assert.deepEqual([s.docs[0].status, x.rows().length, s.posts.length], ["pending", 1, 0]);
});

test("draf: satu klien per permintaan, hanya yang diminta yang disimpan, tidak menimpa draf yang ada", async () => {
  const x = seed();
  const { api } = repliz([doc("k1", "a1", "Buka jam berapa?"), doc("k2", "a2", "Cantik!"), doc("k3", "a1", "Mantap")]);
  await syncComments(x.conn, api, T0);
  const items = draftItems(x.conn, socialAccounts(x.conn, x.nadia), x.robucca);
  assert.deepEqual(items.map((i) => i.body).sort(), ["Buka jam berapa?", "Mantap"]);
  assert.deepEqual(draftItems(x.conn, socialAccounts(x.conn, x.wawan), x.robucca), []);
  const id = (b: string) => x.rows().find((r) => r.body === b)!.id;
  const out = [{ id: id("Mantap"), reply: "Terima kasih, Kak", note: null }, { id: id("Buka jam berapa?"), reply: null, note: "Jam buka belum ada di data" }, { id: id("Cantik!"), reply: "Bocor", note: null }];
  assert.deepEqual(saveDrafts(x.conn, items, out), { drafts: 1, notes: 1 });
  assert.equal(x.rows().find((r) => r.body === "Cantik!")!.draft, null);
  assert.deepEqual(saveDrafts(x.conn, items, [{ id: id("Mantap"), reply: "Timpa", note: null }]), { drafts: 0, notes: 0 });
  assert.deepEqual(draftItems(x.conn, socialAccounts(x.conn, x.nadia), x.robucca), []);
});
