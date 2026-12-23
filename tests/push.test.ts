import { test } from "node:test";
import { createECDH, randomBytes } from "node:crypto";
import assert from "./assertId.ts";
import { openDb } from "../lib/db.ts";
import { dropPush, isPushEndpoint, notifyChat, pushPublicKey, savePush, setHere, type PushPayload, type PushSend } from "../lib/push.ts";
import { markRead, openRoom, sendTeamMessage } from "../lib/teamChat.ts";
import { setPassword } from "../lib/users.ts";

type Agency = "NRT" | "WPB" | "ALL";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: Agency) => ({
    id: Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role, created_at) VALUES (?,?,'x',?,'staff','2026-01-01 00:00:00')").run(name, `${name}@x.id`, agency).lastInsertRowid),
    agency,
  });
  const device = (n: string) => {
    const k = createECDH("prime256v1");
    k.generateKeys();
    return { endpoint: `https://web.push.apple.com/${n}`, p256dh: k.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
  };
  const sent: { to: string; p: PushPayload }[] = [];
  const send: PushSend = async (_, to, p) => { sent.push({ to: to.endpoint.split("/").at(-1)!, p }); return "ok"; };
  const say = (u: { id: number; agency: Agency }, room: string, text: string) => {
    const r = openRoom(u, room)!;
    const x = sendTeamMessage(db, u.id, r, text);
    assert.ok(x.ok);
    return { room: r, msg: x.message };
  };
  const to = () => sent.splice(0).map((s) => s.to).sort();
  return { db, wira: user("Wira", "WPB"), nadia: user("Nadia", "NRT"), boss: user("Boss", "ALL"), device, sent, send, say, to };
}

test("notifikasi: hanya anggota ruang, tidak ke pengirim, ke semua perangkatnya", async () => {
  const { db, wira, nadia, boss, device, send, say, to, sent } = seed();
  savePush(db, wira.id, device("wira"), "id");
  savePush(db, nadia.id, device("nadia"), "id");
  savePush(db, boss.id, device("boss-hp"), "id");
  savePush(db, boss.id, device("boss-mac"), "en");
  const a = say(wira, "all", "Halo semua");
  await notifyChat(db, a.room, a.msg, send);
  const p = sent.find((s) => s.to === "nadia")!.p;
  assert.deepEqual([p.title, p.body, p.url, p.unread], ["Wira · Semua tim", "Halo semua", "/chat?r=all", 1]);
  assert.equal(sent.find((s) => s.to === "boss-mac")!.p.title, "Wira · Everyone", "bahasa mengikuti perangkat");
  assert.deepEqual(to(), ["boss-hp", "boss-mac", "nadia"]);
  const b = say(boss, "WPB", "Khusus WP Build");
  await notifyChat(db, b.room, b.msg, send);
  assert.deepEqual(to(), ["wira"], "Studio Narta tidak menerima isi ruang WP Build");
});

test("notifikasi: ditahan hanya selama orangnya aktif di ruang yang sama", async () => {
  const { db, wira, nadia, device, send, say, to } = seed();
  savePush(db, nadia.id, device("nadia"), "id");
  const { room, msg } = say(wira, "all", "Halo");
  const now = 1_000_000; // jauh di masa lalu, supaya tidak menahan notifikasi di tes lain
  setHere(nadia.id, "all", now - 2000);
  await notifyChat(db, room, msg, send, now);
  assert.deepEqual(to(), []);
  await notifyChat(db, room, msg, send, now + 10_000);
  assert.deepEqual(to(), ["nadia"]);
  setHere(nadia.id, "NRT", now + 20_000);
  await notifyChat(db, room, msg, send, now + 20_000);
  assert.deepEqual(to(), ["nadia"], "sedang di ruang lain: tetap diberi tahu");
});

test("notifikasi: pesan panjang dipotong, gambar saja diberi keterangan, angka mengikuti yang belum dibaca", async () => {
  const { db, wira, nadia, device, send, say, sent } = seed();
  savePush(db, nadia.id, device("nadia"), "id");
  const long = say(wira, "all", "a".repeat(4000));
  await notifyChat(db, long.room, long.msg, send);
  assert.equal(sent[0].p.body, `${"a".repeat(240)}…`);
  markRead(db, nadia.id, "all", long.msg.id);
  await notifyChat(db, long.room, { ...long.msg, body: "", images: [{ id: 1, name: "a.jpg", width: 1, height: 1, thumb: false }] }, send);
  assert.deepEqual([sent[1].p.body, sent[1].p.unread], ["Mengirim 1 gambar", 0]);
});

test("notifikasi: izin yang dicabut dihapus; gangguan sesaat tidak menghapus dan tidak menghentikan yang lain", async () => {
  const { db, wira, nadia, boss, device, say } = seed();
  savePush(db, nadia.id, device("nadia"), "id");
  savePush(db, boss.id, device("boss"), "id");
  const { room, msg } = say(wira, "all", "Halo");
  const count = () => db.prepare("SELECT COUNT(*) FROM push_subs").pluck().get();
  const log = console.error;
  console.error = () => {};
  try {
    await notifyChat(db, room, msg, async (_, d) => { if (d.endpoint.endsWith("nadia")) throw new Error("503"); return "ok"; });
  } finally {
    console.error = log;
  }
  assert.equal(count(), 2);
  await notifyChat(db, room, msg, async (_, d) => (d.endpoint.endsWith("nadia") ? "gone" : "ok"));
  assert.equal(count(), 1);
});

test("notifikasi: satu perangkat milik akun terakhir; keluar, ganti kata sandi, dan hapus akun memutusnya", () => {
  const { db, wira, nadia, device } = seed();
  const owner = () => db.prepare("SELECT user_id FROM push_subs").pluck().all();
  const d = device("hp");
  const id = savePush(db, wira.id, d, "id");
  assert.equal(savePush(db, nadia.id, d, "id"), id);
  assert.deepEqual(owner(), [nadia.id]);
  dropPush(db, wira.id, id);
  assert.deepEqual(owner(), [nadia.id], "akun lain tidak bisa memutus perangkat ini");
  dropPush(db, nadia.id, id);
  assert.deepEqual(owner(), []);
  savePush(db, wira.id, d, "id");
  assert.ok(setPassword(db, wira.id, "kata-sandi-baru-1").ok);
  assert.deepEqual(owner(), []);
  for (let i = 0; i < 13; i++) savePush(db, wira.id, device(`p${i}`), "id");
  assert.equal(owner().length, 10);
  assert.ok(db.prepare("SELECT 1 FROM push_subs WHERE endpoint LIKE '%/p12'").get(), "yang baru didaftarkan tidak ikut terbuang");
  db.prepare("DELETE FROM users WHERE id=?").run(wira.id);
  assert.deepEqual(owner(), []);
});

test("notifikasi: kunci server tetap; hanya alamat layanan notifikasi browser yang diterima", () => {
  const { db } = seed();
  assert.equal(pushPublicKey(db), pushPublicKey(db));
  assert.equal(Buffer.from(pushPublicKey(db), "base64url").length, 65);
  for (const ok of ["https://web.push.apple.com/QabC", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-sg2p.notify.windows.com/w/?token=x"]) assert.ok(isPushEndpoint(ok), ok);
  for (const bad of ["http://web.push.apple.com/x", "https://localhost/x", "https://169.254.169.254/x", "https://fcm.googleapis.com.evil.id/x", "https://evilpush.apple.com.id/x", "https://web.push.apple.com:8443/x", "https://a@fcm.googleapis.com/x", "x"]) assert.ok(!isPushEndpoint(bad), bad);
});
