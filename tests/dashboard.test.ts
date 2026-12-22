import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { contentOfMonth, teamProgress, upcomingTasks } from "../lib/dashboard.ts";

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
