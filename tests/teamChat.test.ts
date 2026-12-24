import { test } from "node:test";
import assert from "./assertId.ts";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { MAX_PINS } from "../lib/config.ts";
import { changedMessages, listRooms, markRead, MAX_TEAM_MESSAGE, messageReaders, olderMessages, openRoom, pinMessage, reactTo, recallMessage, roomMessages, roomState, sendTeamMessage, unreadByRoom } from "../lib/teamChat.ts";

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
  const changed = (rev: number, from: number, key = "WPB") => changedMessages(db, boss.id, openRoom(boss, key)!, rev, from).map((m) => [m.id, m.recalled]);
  assert.deepEqual([changed(0, 0), changed(0, a), changed(0, a + 1), changed(1, 0), changed(0, 0, "all")], [[[a, true]], [[a, true]], [], [], []]);

  const at = () => db.prepare("SELECT recalled_at FROM team_messages WHERE id=?").pluck().get(a);
  db.prepare("UPDATE team_messages SET recalled_at='2026-01-01 00:00:00' WHERE id=?").run(a);
  assert.ok(recallMessage(db, wira, a), "diulang: tetap berhasil");
  assert.equal(at(), "2026-01-01 00:00:00");
  db.prepare("UPDATE users SET agency='NRT' WHERE id=?").run(wira.id);
  assert.equal(recallMessage(db, { ...wira, agency: "NRT" }, b), null, "pindah divisi: ruang lamanya sudah tertutup");
});

/** Semua orang di seed(), dengan pintasan untuk mengirim pesan. */
function chat() {
  const s = seed();
  const say = (u: { id: number; agency: "NRT" | "WPB" | "ALL" }, key: string, t: string, reply: number | null = null) => {
    const r = sendTeamMessage(s.db, u.id, openRoom(u, key)!, t, [], reply);
    assert.ok(r.ok);
    return r.message;
  };
  return { ...s, say, wpb: openRoom(s.wira, "WPB")! };
}

test("chat tim: balasan membawa kutipan; kutipannya ikut hilang bila pesan asalnya ditarik", () => {
  const { db, wira, boss, say, wpb } = chat();
  const a = say(wira, "WPB", "Survei jam berapa?");
  const b = say(boss, "WPB", "Jam 9", a.id);
  assert.deepEqual(b.reply, { id: a.id, author: "Wira", mine: false, body: "Survei jam berapa?", image: null, recalled: false });
  assert.equal(roomMessages(db, wira.id, wpb)[1].reply?.mine, true);
  const other = say(boss, "all", "Ruang lain");
  assert.equal(sendTeamMessage(db, wira.id, wpb, "x", [], other.id).ok, false, "tidak bisa mengutip isi ruang lain");
  const { rev } = roomState(db, boss.id, wpb);
  recallMessage(db, wira, a.id);
  assert.deepEqual(changedMessages(db, boss.id, wpb, rev, 0).map((x) => [x.id, x.recalled, x.reply?.recalled, x.reply?.body]), [[a.id, true, undefined, undefined], [b.id, false, true, ""]]);
  assert.match((sendTeamMessage(db, boss.id, wpb, "x", [], a.id) as { error: string }).error, /sudah ditarik/);
});

test("chat tim: satu reaksi per orang, hanya di ruang yang boleh dimasuki, hilang bersama pesannya", () => {
  const { db, wira, nadia, boss, say, wpb } = chat();
  const a = say(boss, "WPB", "Selesai");
  assert.equal(reactTo(db, nadia, a.id, "👍"), null, "divisi lain");
  reactTo(db, wira, a.id, "👍");
  reactTo(db, wira, a.id, "❤️");
  assert.deepEqual(reactTo(db, boss, a.id, "🙏")?.message.reactions, [{ emoji: "❤️", name: "Wira", mine: false }, { emoji: "🙏", name: "Boss", mine: true }]);
  assert.deepEqual(changedMessages(db, wira.id, wpb, 2, 0).map((x) => x.reactions.length), [2]);
  assert.equal(reactTo(db, wira, a.id, null)?.message.reactions.length, 1);
  assert.deepEqual(unreadByRoom(db, wira), { WPB: 1 }, "reaksi bukan pesan baru");
  recallMessage(db, boss, a.id);
  assert.deepEqual(roomMessages(db, wira.id, wpb)[0].reactions, []);
  assert.equal(reactTo(db, wira, a.id, "👍"), null, "pesan yang ditarik tidak bisa diberi reaksi");
});

test("chat tim: sematan berlaku untuk seluruh ruang, dibatasi, dan lepas saat pesannya ditarik", () => {
  const { db, wira, nadia, boss, say, wpb } = chat();
  const ids = Array.from({ length: MAX_PINS + 1 }, (_, i) => say(wira, "WPB", `Pesan ${i}`).id);
  const pins = () => roomState(db, boss.id, wpb).pins.map((p) => p.id);
  assert.equal(pinMessage(db, nadia, ids[0], true), null);
  ids.forEach((id, i) => { pinMessage(db, boss, id, true); db.prepare("UPDATE team_messages SET pinned_at=? WHERE id=?").run(`2026-01-0${i + 1} 00:00:00`, id); });
  assert.deepEqual(pins(), ids.slice(1).reverse(), "terbaru di atas, yang terlama dilepas");
  assert.equal(roomMessages(db, boss.id, wpb)[0].pinned, false);
  pinMessage(db, wira, ids[1], false);
  recallMessage(db, wira, ids[2]);
  assert.deepEqual(pins(), [ids[3]]);
  assert.deepEqual(olderMessages(db, wira.id, wpb, ids[1], ids[3]).map((x) => x.id), [ids[1], ids[2]]);
});

test("chat tim: biru hanya setelah semua anggota ruang membaca; Info menyebut siapa dan kapan", () => {
  const { db, wira, nadia, boss, user, say, wpb } = chat();
  const budi = user("Budi", "WPB");
  const a = say(wira, "WPB", "Gambar final sudah diunggah").id;
  const read = () => roomState(db, wira.id, wpb).read;
  const names = () => { const r = messageReaders(db, wira, a)!; return [r.read.map((x) => x.name), r.unread.map((x) => x.name)]; };
  assert.equal(read(), 0);
  assert.deepEqual(names(), [[], ["Boss", "Budi"]], "Nadia bukan anggota ruang ini");
  markRead(db, boss.id, "WPB", a);
  assert.ok(read() < a, "Budi belum membaca");
  db.prepare("UPDATE team_seen SET read_at='2026-12-24 02:15:00' WHERE user_id=?").run(boss.id);
  assert.deepEqual(messageReaders(db, wira, a)!.read, [{ name: "Boss", photo: null, day: "2026-12-24", time: "09:15" }]);
  markRead(db, budi.id, "WPB", 9_999_999);
  assert.equal(read(), a);
  assert.deepEqual(names()[1], []);
  const b = say(wira, "WPB", "Satu lagi").id;
  assert.equal(read(), a, "id karangan dari browser tidak menandai pesan yang belum ditulis");
  assert.equal(messageReaders(db, boss, b), null, "Info hanya untuk pengirimnya");
  assert.equal(messageReaders(db, nadia, a), null);

  user("Baru", "WPB", "2999-01-01 00:00:00");
  assert.deepEqual([read(), names()[1]], [a, []], "akun baru tidak menahan pesan lama");
  db.prepare("DELETE FROM team_seen WHERE user_id=?").run(boss.id);
  assert.deepEqual(messageReaders(db, wira, a)!.read.find((x) => x.name === "Boss"), { name: "Boss", photo: null, day: null, time: null }, "dibaca sebelum jam dicatat");
});
