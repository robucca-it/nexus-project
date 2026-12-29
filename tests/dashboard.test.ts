import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { contentOfMonth, myOpenTasks, perDay, projectCards, teamProgress, upcomingTasks, weekOf } from "../lib/dashboard.ts";

function setup() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien A')").run().lastInsertRowid);
  const n = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const w = createProject(db, { agency: "WPB", clientId: c, title: "Desain", kind: "proyek", year: 2026 });
  const u = (name: string, agency: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@x.id`, agency).lastInsertRowid);
  const rani = u("Rani", "NRT"), sekar = u("Sekar", "WPB");
  const t = (pid: number, title: string, who: number | null, due: string | null, st: string) =>
    db.prepare("INSERT INTO tasks (project_id, title, assignee_id, due_date, status) VALUES (?, ?, ?, ?, ?)").run(pid, title, who, due, st);
  return { db, n, w, rani, sekar, t };
}

test("tugas mendatang: termasuk yang terlambat, tanpa yang selesai atau lewat batas, patuh divisi dan filter PIC", () => {
  const { db, n, w, rani, sekar, t } = setup();
  t(n.id, "terlambat", rani, "2026-12-10", "todo");
  t(n.id, "minggu ini", rani, "2026-12-16", "dikerjakan");
  t(n.id, "selesai", rani, "2026-12-12", "selesai");
  t(n.id, "jauh", rani, "2027-02-01", "todo");
  t(n.id, "tanpa tenggat", rani, null, "todo");
  t(w.id, "milik WPB", sekar, "2026-12-15", "todo");
  const all = upcomingTasks(db, null, "2026-12-21", null).map((x) => x.title);
  assert.deepEqual(all, ["terlambat", "milik WPB", "minggu ini"]);
  // Status ikut dikirim: batal centang di dashboard mengembalikan status semula, bukan selalu "todo".
  assert.deepEqual(upcomingTasks(db, null, "2026-12-21", null).map((x) => x.status), ["todo", "todo", "dikerjakan"]);
  assert.deepEqual(upcomingTasks(db, "NRT", "2026-12-21", null).map((x) => x.title), ["terlambat", "minggu ini"]);
  assert.deepEqual(upcomingTasks(db, null, "2026-12-21", sekar).map((x) => x.title), ["milik WPB"]);
});

test("progress tim: hitung selesai, jalan, terlambat per orang; proyek batal diabaikan; user divisi lain tidak muncul", () => {
  const { db, n, w, rani, t } = setup();
  t(n.id, "a", rani, "2026-12-01", "todo");
  t(n.id, "b", rani, "2026-12-20", "todo");
  t(n.id, "c", rani, "2026-12-20", "selesai");
  t(n.id, "d", rani, null, "todo");
  db.prepare("UPDATE projects SET status='batal' WHERE id=?").run(w.id);
  t(w.id, "e", rani, "2026-12-01", "todo");
  const p = teamProgress(db, "NRT", "2026-12-14");
  assert.deepEqual(p, [{ id: rani, name: "Rani", avatar: null, done: 1, ongoing: 2, late: 1 }]);
  assert.equal(teamProgress(db, null, "2026-12-14").length, 2);
});

test("konten bulanan: hanya bulan itu, tanpa status ide, patuh divisi", () => {
  const { db, n, w } = setup();
  const ci = (pid: number, d: string, st: string) =>
    db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, ?, 'TikTok', 'x', ?)").run(pid, d, st);
  ci(n.id, "2026-12-03", "terbit");
  ci(n.id, "2026-12-20", "ide");
  ci(n.id, "2027-01-02", "draf");
  ci(w.id, "2026-12-05", "draf");
  assert.equal(contentOfMonth(db, null, "2026-12").length, 2);
  assert.deepEqual(contentOfMonth(db, "NRT", "2026-12").map((c) => c.status), ["terbit"]);
});

test("kartu proyek: aktif dan arsip terpisah, terbaru dulu, jumlah tugas benar, patuh divisi", () => {
  const { db, n, w, rani, t } = setup();
  t(n.id, "a", rani, null, "selesai");
  t(n.id, "b", rani, null, "todo");
  const open = projectCards(db, null, false);
  assert.deepEqual(open.map((p) => p.id), [w.id, n.id]);
  assert.deepEqual([open[1].tasks, open[1].done], [2, 1]);
  assert.deepEqual(projectCards(db, "NRT", false).map((p) => p.id), [n.id]);
  assert.deepEqual(projectCards(db, null, true), []);
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(n.id);
  db.prepare("UPDATE projects SET status='batal' WHERE id=?").run(w.id);
  assert.equal(projectCards(db, null, true).length, 2);
  assert.deepEqual(projectCards(db, "WPB", true).map((p) => p.id), [w.id]);
  db.prepare("UPDATE projects SET status='ditahan' WHERE id=?").run(w.id);
  assert.deepEqual([projectCards(db, "WPB", true).length, projectCards(db, "WPB", false).length], [1, 0], "ditahan (data lama) ikut arsip");
});

test("tugas saya: hanya milik sendiri yang terbuka, tanpa tenggat di akhir, patuh divisi", () => {
  const { db, n, w, rani, sekar, t } = setup();
  t(n.id, "tanpa tenggat", rani, null, "todo");
  t(n.id, "besok", rani, "2026-12-15", "review");
  t(n.id, "beres", rani, "2026-12-14", "selesai");
  t(n.id, "orang lain", sekar, "2026-12-14", "todo");
  t(w.id, "divisi lain", rani, "2026-12-10", "todo");
  assert.deepEqual(myOpenTasks(db, rani, "NRT").map((x) => x.title), ["besok", "tanpa tenggat"]);
  assert.equal(myOpenTasks(db, rani, null).length, 3);
});

test("rentang minggu Senin sampai Minggu dan hitungan per hari", () => {
  assert.deepEqual(weekOf("2026-12-23"), { from: "2026-12-21", to: "2026-12-27" });
  assert.deepEqual(weekOf("2026-12-27"), { from: "2026-12-21", to: "2026-12-27" });
  assert.deepEqual(weekOf("2027-01-01"), { from: "2026-12-28", to: "2027-01-03" });
  assert.deepEqual(perDay(["2026-12-22", null, "2026-12-22", "2026-12-24", "2026-12-30"], "2026-12-21", "2026-12-24"), [0, 2, 0, 1]);
});
