import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { listRooms, markRead, MAX_TEAM_MESSAGE, openRoom, recalledSince, recallMessage, roomMessages, sendTeamMessage, unreadByRoom } from "../lib/teamChat.ts";

const unreadTotal = (db: DB, u: { id: number; agency: "NRT" | "WPB" | "ALL" }) => Object.values(unreadByRoom(db, u)).reduce((a, n) => a + n, 0);

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string, created = "2026-01-01 00:00:00") => {
    const id = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role, created_at) VALUES (?,?,?,?,?,?)").run(name, `${name}@x.id`, "x", agency, "staff", created).lastInsertRowid);
    return { id, agency: agency as "NRT" | "WPB" | "ALL" };
  };
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const wpbProject = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  return { db, wira: user("Wira", "WPB"), nadia: user("Nadia", "NRT"), boss: user("Boss", "ALL"), user, wpbProject };
}

/** Pesan lama dari ruang per proyek, sebelum ruang itu ditutup. */
const oldProjectMessage = (db: DB, projectId: number, userId: number) => db.prepare("INSERT INTO team_messages (scope, project_id, user_id, body) VALUES ('project',?,?,'arsip')").run(projectId, userId);

test("chat tim: hanya tiga ruang; staf masuk ruang bersama dan divisinya", () => {
  const { db, wira, nadia, boss, wpbProject } = seed();
  assert.equal(openRoom(wira, "all")?.label, "Semua tim");
  assert.equal(openRoom(wira, "WPB")?.key, "WPB");
  assert.equal(openRoom(wira, "NRT"), null, "staf WPB tidak masuk ruang Studio Narta");
  assert.equal(openRoom(nadia, "WPB"), null);
  for (const bad of ["", "project", `p${wpbProject}`, "x", "ALL", null, 5, ["all"]]) assert.equal(openRoom(boss, bad), null, String(bad));
  const keys = (u: typeof wira) => listRooms(db, u).map((r) => r.key);
  assert.deepEqual([keys(wira), keys(nadia), keys(boss)], [["all", "WPB"], ["all", "NRT"], ["all", "WPB", "NRT"]]);
});

test("chat tim: pesan lama ruang proyek tidak tampil dan tidak dihitung belum dibaca", () => {
  const { db, wira, boss, wpbProject } = seed();
  oldProjectMessage(db, wpbProject, boss.id);
  assert.deepEqual(unreadByRoom(db, wira), {}, "kalau ikut dihitung, angkanya tidak akan pernah hilang");
  for (const r of listRooms(db, wira)) {
    assert.equal(r.lastAt, null);
    assert.deepEqual(roomMessages(db, wira.id, r), []);
  }
});

test("chat tim: kirim, isi diperiksa, ambil pesan sesudah id tertentu", () => {
  const { db, wira, boss } = seed();
  const room = openRoom(wira, "WPB")!;
  assert.deepEqual(sendTeamMessage(db, wira.id, room, "   \n "), { ok: false, error: "Pesan wajib diisi." });
  assert.match((sendTeamMessage(db, wira.id, room, "x".repeat(MAX_TEAM_MESSAGE + 1)) as { error: string }).error, /terlalu panjang/);
  const a = sendTeamMessage(db, wira.id, room, "  Survei besok jam 9\r\nsiapkan meteran  ");
  assert.ok(a.ok);
  assert.equal(a.message.body, "Survei besok jam 9\nsiapkan meteran");
  assert.ok(a.message.mine && /^\d{2}:\d{2}$/.test(a.message.time) && /^\d{4}-\d{2}-\d{2}$/.test(a.message.day));
  const b = sendTeamMessage(db, boss.id, openRoom(boss, "WPB")!, "Siap");
  assert.ok(b.ok);
  sendTeamMessage(db, boss.id, openRoom(boss, "all")!, "Pengumuman umum");
  assert.deepEqual(roomMessages(db, wira.id, room).map((m) => [m.body.slice(0, 6), m.author, m.mine]), [["Survei", "Wira", true], ["Siap", "Boss", false]], "hanya pesan ruang ini, urut lama ke baru");
  assert.deepEqual(roomMessages(db, wira.id, room, a.message.id).map((m) => m.body), ["Siap"]);
  assert.deepEqual(roomMessages(db, wira.id, room, b.message.id), []);
});

test("chat tim: belum dibaca tidak menghitung pesan sendiri, ruang tertutup, atau riwayat sebelum akun dibuat", () => {
  const { db, wira, nadia, boss, user } = seed();
  const say = (u: { id: number; agency: "NRT" | "WPB" | "ALL" }, key: string, t = "halo") => { const r = sendTeamMessage(db, u.id, openRoom(u, key)!, t); assert.ok(r.ok); return r.message.id; };
  say(boss, "all");
  say(boss, "WPB");
  say(boss, "NRT");
  say(wira, "WPB");
  assert.equal(unreadTotal(db, wira), 1, "all; bukan NRT; mengirim di WPB berarti WPB sudah dibaca");
  assert.equal(unreadTotal(db, nadia), 2, "all + NRT; pesan di WPB tidak terlihat");
  const last = say(boss, "WPB", "lagi");
  assert.equal(unreadTotal(db, wira), 2);
  markRead(db, wira.id, "WPB", last);
  assert.equal(unreadTotal(db, wira), 1);
  markRead(db, wira.id, "WPB", 1);
  assert.equal(unreadTotal(db, wira), 1, "tanda baca tidak pernah mundur");
  assert.deepEqual(unreadByRoom(db, wira), { all: 1 }, "angka per ruang; ruang yang sudah dibaca tidak ikut");
  const newbie = user("Baru", "WPB", "2999-01-01 00:00:00");
  assert.equal(unreadTotal(db, newbie), 0, "akun baru tidak mewarisi riwayat sebagai belum dibaca");
});

test("chat tim: pesan membawa foto profil pengirim bila ada", () => {
  const { db, wira, nadia, boss } = seed();
  db.prepare("UPDATE users SET avatar='v7' WHERE id=?").run(wira.id);
  const all = openRoom(boss, "all")!;
  sendTeamMessage(db, wira.id, all, "pakai foto");
  sendTeamMessage(db, nadia.id, all, "tanpa foto");
  assert.deepEqual(roomMessages(db, boss.id, all).map((m) => [m.author, m.photo]), [["Wira", `/avatar/${wira.id}?v=v7`], ["Nadia", null]]);
});

test("chat tim: pesan lama proyek ikut terhapus bersama proyeknya; pesan akun terhapus tetap ada", () => {
  const { db, wira, boss, wpbProject } = seed();
  oldProjectMessage(db, wpbProject, wira.id);
  sendTeamMessage(db, wira.id, openRoom(wira, "all")!, "halo semua");
  db.prepare("DELETE FROM projects WHERE id=?").run(wpbProject);
  assert.equal(db.prepare("SELECT COUNT(*) FROM team_messages WHERE scope='project'").pluck().get(), 0);
  db.prepare("DELETE FROM users WHERE id=?").run(wira.id);
  assert.deepEqual(roomMessages(db, boss.id, openRoom(boss, "all")!).map((m) => [m.author, m.body]), [[null, "halo semua"]]);
});

test("chat tim: tarik pesan hanya oleh pengirimnya; isinya terhapus dan tidak dihitung belum dibaca", () => {
  const { db, wira, boss, wpbProject } = seed();
  const room = openRoom(wira, "WPB")!;
  const say = (t: string) => { const r = sendTeamMessage(db, wira.id, room, t); assert.ok(r.ok); return r.message.id; };
  const [a, b] = [say("salah kirim"), say("tetap")];
  assert.equal(recallMessage(db, boss, a), null, "super admin pun tidak menarik pesan orang lain");
  assert.equal(recallMessage(db, wira, 999), null);
  oldProjectMessage(db, wpbProject, wira.id);
  assert.equal(recallMessage(db, wira, b + 1), null, "arsip ruang proyek tidak tersentuh");
  assert.deepEqual(unreadByRoom(db, boss), { WPB: 2 });

  const r = recallMessage(db, wira, a);
  assert.ok(r?.message.recalled && r.message.body === "" && r.message.mine);
  assert.equal(db.prepare("SELECT body FROM team_messages WHERE id=?").pluck().get(a), "", "isi benar-benar hilang dari database");
  assert.deepEqual(roomMessages(db, boss.id, room).map((m) => [m.body, m.recalled]), [["", true], ["tetap", false]]);
  assert.deepEqual(unreadByRoom(db, boss), { WPB: 1 });
  assert.deepEqual([recalledSince(db, room, 0), recalledSince(db, room, a), recalledSince(db, room, a + 1), recalledSince(db, openRoom(wira, "all")!, 0)], [[a], [a], [], []]);

  const at = () => db.prepare("SELECT recalled_at FROM team_messages WHERE id=?").pluck().get(a);
  db.prepare("UPDATE team_messages SET recalled_at='2026-01-01 00:00:00' WHERE id=?").run(a);
  assert.ok(recallMessage(db, wira, a), "diulang: tetap berhasil");
  assert.equal(at(), "2026-01-01 00:00:00");
  db.prepare("UPDATE users SET agency='NRT' WHERE id=?").run(wira.id);
  assert.equal(recallMessage(db, { ...wira, agency: "NRT" }, b), null, "pindah divisi: ruang lamanya sudah tertutup");
});
