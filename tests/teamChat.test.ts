import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { listRooms, markRead, MAX_TEAM_MESSAGE, openRoom, roomMessages, sendTeamMessage, unreadByRoom } from "../lib/teamChat.ts";

const unreadTotal = (db: DB, u: { id: number; agency: "NRT" | "WPB" | "ALL" }) => Object.values(unreadByRoom(db, u)).reduce((a, n) => a + n, 0);

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string, created = "2026-01-01 00:00:00") => {
    const id = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role, created_at) VALUES (?,?,?,?,?,?)").run(name, `${name}@x.id`, "x", agency, "staff", created).lastInsertRowid);
    return { id, agency: agency as "NRT" | "WPB" | "ALL" };
  };
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const wpbProject = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const nrtProject = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 }).id;
  return { db, wira: user("Wira", "WPB"), nadia: user("Nadia", "NRT"), boss: user("Boss", "ALL"), user, wpbProject, nrtProject };
}

test("chat tim: akses ruang per divisi dan per proyek", () => {
  const { db, wira, nadia, boss, wpbProject, nrtProject } = seed();
  assert.equal(openRoom(db, wira, "all")?.label, "Semua tim");
  assert.equal(openRoom(db, wira, "WPB")?.scope, "WPB");
  assert.equal(openRoom(db, wira, "NRT"), null, "staf WPB tidak masuk ruang Studio Narta");
  assert.equal(openRoom(db, nadia, "WPB"), null);
  assert.equal(openRoom(db, wira, `p${wpbProject}`)?.projectId, wpbProject);
  assert.equal(openRoom(db, wira, `p${nrtProject}`), null, "ruang proyek divisi lain tertutup");
  assert.ok(openRoom(db, boss, "NRT") && openRoom(db, boss, `p${wpbProject}`), "super admin masuk semua ruang");
  for (const bad of ["", "p0", "p999", "p1x", "x", "ALL", null, 5, ["all"]]) assert.equal(openRoom(db, boss, bad), null, String(bad));
});

test("chat tim: kirim, isi diperiksa, ambil pesan sesudah id tertentu", () => {
  const { db, wira, boss } = seed();
  const room = openRoom(db, wira, "WPB")!;
  assert.deepEqual(sendTeamMessage(db, wira.id, room, "   \n "), { ok: false, error: "Pesan wajib diisi." });
  assert.match((sendTeamMessage(db, wira.id, room, "x".repeat(MAX_TEAM_MESSAGE + 1)) as { error: string }).error, /terlalu panjang/);
  const a = sendTeamMessage(db, wira.id, room, "  Survei besok jam 9\r\nsiapkan meteran  ");
  assert.ok(a.ok);
  assert.equal(a.message.body, "Survei besok jam 9\nsiapkan meteran");
  assert.ok(a.message.mine && /^\d{2}:\d{2}$/.test(a.message.time) && /^\d{4}-\d{2}-\d{2}$/.test(a.message.day));
  const b = sendTeamMessage(db, boss.id, openRoom(db, boss, "WPB")!, "Siap");
  assert.ok(b.ok);
  sendTeamMessage(db, boss.id, openRoom(db, boss, "all")!, "Pengumuman umum");
  assert.deepEqual(roomMessages(db, wira.id, room).map((m) => [m.body.slice(0, 6), m.author, m.mine]), [["Survei", "Wira", true], ["Siap", "Boss", false]], "hanya pesan ruang ini, urut lama ke baru");
  assert.deepEqual(roomMessages(db, wira.id, room, a.message.id).map((m) => m.body), ["Siap"]);
  assert.deepEqual(roomMessages(db, wira.id, room, b.message.id), []);
});

test("chat tim: belum dibaca tidak menghitung pesan sendiri, ruang tertutup, atau riwayat sebelum akun dibuat", () => {
  const { db, wira, nadia, boss, user, wpbProject, nrtProject } = seed();
  const say = (u: { id: number; agency: "NRT" | "WPB" | "ALL" }, key: string, t = "halo") => { const r = sendTeamMessage(db, u.id, openRoom(db, u, key)!, t); assert.ok(r.ok); return r.message.id; };
  say(boss, "all");
  say(boss, "WPB");
  say(boss, "NRT");
  say(boss, `p${wpbProject}`);
  say(boss, `p${nrtProject}`);
  say(wira, "WPB");
  assert.equal(unreadTotal(db, wira), 2, "all + proyek WPB; bukan NRT; mengirim di WPB berarti WPB sudah dibaca");
  assert.equal(unreadTotal(db, nadia), 3, "all + NRT + proyek NRT; pesan di WPB tidak terlihat");
  const last = say(boss, "WPB", "lagi");
  assert.equal(unreadTotal(db, wira), 3);
  markRead(db, wira.id, "WPB", last);
  assert.equal(unreadTotal(db, wira), 2);
  markRead(db, wira.id, "WPB", 1);
  assert.equal(unreadTotal(db, wira), 2, "tanda baca tidak pernah mundur");
  const rooms = listRooms(db, wira, null);
  assert.deepEqual(rooms.map((r) => r.key), ["all", "WPB", `p${wpbProject}`]);
  assert.deepEqual(unreadByRoom(db, wira), { all: 1, [`p${wpbProject}`]: 1 }, "angka per ruang; ruang yang sudah dibaca tidak ikut");
  const newbie = user("Baru", "WPB", "2999-01-01 00:00:00");
  assert.equal(unreadTotal(db, newbie), 0, "akun baru tidak mewarisi riwayat sebagai belum dibaca");
  assert.equal(listRooms(db, nadia, openRoom(db, nadia, `p${nrtProject}`)).some((r) => r.key === `p${nrtProject}`), true);
});

test("chat tim: semua proyek aktif yang boleh dilihat tampil di daftar, tanpa menunggu pesan", () => {
  const { db, wira, nadia, boss, wpbProject, nrtProject } = seed();
  const c = Number(db.prepare("SELECT id FROM clients").pluck().get());
  const second = createProject(db, { agency: "WPB", clientId: c, title: "Rumah", kind: "proyek", year: 2026 }).id;
  const done = createProject(db, { agency: "WPB", clientId: c, title: "Lama", kind: "proyek", year: 2026 }).id;
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(done);
  const keys = (u: typeof wira) => listRooms(db, u, null).filter((r) => r.scope === "project").map((r) => r.key);
  assert.deepEqual(keys(wira), [`p${second}`, `p${wpbProject}`], "proyek terbaru dulu; proyek selesai tanpa pesan disembunyikan");
  assert.deepEqual(keys(nadia), [`p${nrtProject}`], "staf hanya melihat proyek divisinya");
  sendTeamMessage(db, wira.id, openRoom(db, wira, `p${done}`)!, "arsip");
  sendTeamMessage(db, wira.id, openRoom(db, wira, `p${wpbProject}`)!, "update");
  assert.deepEqual(keys(wira), [`p${wpbProject}`, `p${done}`, `p${second}`], "yang ada pesan terbaru di atas; proyek selesai yang punya pesan tetap tampil");
  assert.equal(keys(boss).length, 4);
});

test("chat tim: pesan membawa foto profil pengirim bila ada", () => {
  const { db, wira, nadia, boss } = seed();
  db.prepare("UPDATE users SET avatar='v7' WHERE id=?").run(wira.id);
  const all = openRoom(db, boss, "all")!;
  sendTeamMessage(db, wira.id, all, "pakai foto");
  sendTeamMessage(db, nadia.id, all, "tanpa foto");
  assert.deepEqual(roomMessages(db, boss.id, all).map((m) => [m.author, m.photo]), [["Wira", `/avatar/${wira.id}?v=v7`], ["Nadia", null]]);
});

test("chat tim: pesan proyek ikut terhapus bersama proyeknya; pesan akun terhapus tetap ada", () => {
  const { db, wira, boss, wpbProject } = seed();
  sendTeamMessage(db, wira.id, openRoom(db, wira, `p${wpbProject}`)!, "catatan proyek");
  sendTeamMessage(db, wira.id, openRoom(db, wira, "all")!, "halo semua");
  db.prepare("DELETE FROM projects WHERE id=?").run(wpbProject);
  assert.equal(db.prepare("SELECT COUNT(*) FROM team_messages WHERE scope='project'").pluck().get(), 0);
  db.prepare("DELETE FROM users WHERE id=?").run(wira.id);
  assert.deepEqual(roomMessages(db, boss.id, openRoom(db, boss, "all")!).map((m) => [m.author, m.body]), [[null, "halo semua"]]);
});
