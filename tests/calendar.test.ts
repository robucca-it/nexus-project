import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { isMonth, monthItems, monthWeeks, shiftMonth } from "../lib/calendar.ts";
import { addTodo, deleteTodo, listTodos, toggleTodo } from "../lib/todos.ts";

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: string) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@test.id`, agency).lastInsertRowid);
  const ana = user("Ana", "NRT"), budi = user("Budi", "WPB"), cici = user("Cici", "ALL");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi Senja", kind: "retainer", year: 2026 });
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 });
  return { db, ana, budi, cici, nrt, wpb };
}
const task = (db: DB, pid: number, title: string, due: string | null, assignee: number | null, status = "todo") =>
  db.prepare("INSERT INTO tasks (project_id, title, due_date, assignee_id, status) VALUES (?, ?, ?, ?, ?)").run(pid, title, due, assignee, status);
const TODAY = "2026-12-14";

test("shiftMonth dan isMonth", () => {
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
  assert.equal(shiftMonth("2026-01", -1), "2025-12");
  assert.equal(shiftMonth("2026-03", -14), "2025-01");
  assert.ok(isMonth("2026-12"));
  for (const bad of ["2026-13", "2026-00", "2026-1", "26-12", "2026-12-01", "", undefined, ["2026-12"]]) assert.ok(!isMonth(bad), String(bad));
});

test("monthWeeks: minggu Senin sampai Minggu yang menutupi bulan", () => {
  // Desember 2026: tanggal 1 jatuh hari Selasa, 31 hari Kamis.
  const dec = monthWeeks("2026-12");
  assert.equal(dec.length, 5);
  assert.deepEqual(dec[0].map((d) => d.date.slice(5)), ["11-30", "12-01", "12-02", "12-03", "12-04", "12-05", "12-06"]);
  assert.deepEqual(dec[0].map((d) => d.inMonth), [false, true, true, true, true, true, true]);
  assert.equal(dec[4][6].date, "2027-01-03");
  assert.equal(dec.flat().filter((d) => d.inMonth).length, 31);
  // Februari 2027 mulai Senin dan pas 4 minggu; Agustus 2026 mulai Sabtu dan butuh 6 minggu.
  assert.equal(monthWeeks("2027-02").length, 4);
  assert.ok(monthWeeks("2027-02").flat().every((d) => d.inMonth));
  assert.equal(monthWeeks("2026-08").length, 6);
  assert.equal(monthWeeks("2028-02").flat().filter((d) => d.inMonth).length, 29, "tahun kabisat");
});

test("monthItems: gabungan empat sumber, batas bulan, selesai dan terlambat", () => {
  const { db, ana, cici, nrt, wpb } = seed();
  task(db, nrt.id, "Foto produk", "2026-12-10", ana);
  task(db, nrt.id, "Edit reel", "2026-12-20", ana, "selesai");
  task(db, wpb.id, "Denah lantai 1", "2026-12-14", null);
  task(db, nrt.id, "Tanpa tenggat", null, ana);
  task(db, nrt.id, "Bulan lalu", "2026-11-30", ana);
  task(db, nrt.id, "Bulan depan", "2027-01-01", ana);
  db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, '2026-12-10', 'Instagram Reels', 'Behind the bar', 'draf'), (?, '2026-12-25', 'TikTok', 'Promo Natal', 'terbit')").run(nrt.id, nrt.id);
  db.prepare("UPDATE projects SET due_date='2026-12-31' WHERE id=?").run(wpb.id);
  addTodo(db, cici, "Telepon vendor", "2026-12-10");
  addTodo(db, cici, "Tanpa tanggal", null);
  addTodo(db, ana, "Milik Ana", "2026-12-10");

  const all = monthItems(db, { id: cici, scope: null }, "2026-12", TODAY);
  assert.deepEqual(all.map((i) => [i.date.slice(8), i.kind, i.title, i.done, i.late]), [
    ["10", "task", "Foto produk", false, true],
    ["10", "content", "Behind the bar", false, true],
    ["10", "todo", "Telepon vendor", false, true],
    ["14", "task", "Denah lantai 1", false, false],
    ["20", "task", "Edit reel", true, false],
    ["25", "content", "Promo Natal", true, false],
    ["31", "deadline", "Kafe Baru", false, false],
  ]);
  assert.equal(all[0].sub, "SMM Kopi Senja · Ana");
  assert.equal(all[0].href, `/projects/${nrt.id}`);
  assert.equal(all[1].href, `/projects/${nrt.id}/konten?m=2026-12`);
  assert.equal(all[3].sub, "Kafe Baru", "tugas tanpa PIC hanya menampilkan nama proyek");
  assert.equal(all[2].href, "/tasks#todo");
  // To-do orang lain tidak pernah ikut, juga untuk pengguna dengan akses semua divisi.
  assert.ok(!all.some((i) => i.title === "Milik Ana"));
});

test("monthItems: dibatasi divisi, dan 'Saya saja' hanya tugas sendiri + to-do sendiri", () => {
  const { db, ana, budi, nrt, wpb } = seed();
  task(db, nrt.id, "Tugas Ana", "2026-12-10", ana);
  task(db, nrt.id, "Tugas NRT tanpa PIC", "2026-12-11", null);
  task(db, wpb.id, "Tugas Budi", "2026-12-12", budi);
  db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea) VALUES (?, '2026-12-15', 'TikTok', 'Konten NRT')").run(nrt.id);
  db.prepare("UPDATE projects SET due_date='2026-12-30'").run();
  addTodo(db, ana, "To-do Ana", "2026-12-13");

  const titles = (me: { id: number; scope: string | null }, mine = false) => monthItems(db, me, "2026-12", TODAY, mine).map((i) => i.title);
  assert.deepEqual(titles({ id: ana, scope: "NRT" }), ["Tugas Ana", "Tugas NRT tanpa PIC", "To-do Ana", "Konten NRT", "SMM Kopi Senja"]);
  assert.deepEqual(titles({ id: budi, scope: "WPB" }), ["Tugas Budi", "Kafe Baru"]);
  assert.deepEqual(titles({ id: ana, scope: "NRT" }, true), ["Tugas Ana", "To-do Ana"]);
  assert.deepEqual(titles({ id: budi, scope: "WPB" }, true), ["Tugas Budi"]);

  // Proyek batal atau ditahan hilang dari kalender; proyek selesai tetap tampil sebagai selesai.
  db.prepare("UPDATE projects SET status='ditahan' WHERE id=?").run(nrt.id);
  assert.deepEqual(titles({ id: ana, scope: "NRT" }), ["To-do Ana"]);
  db.prepare("UPDATE projects SET status='selesai' WHERE id=?").run(wpb.id);
  const done = monthItems(db, { id: budi, scope: "WPB" }, "2026-12", "2027-01-05").find((i) => i.kind === "deadline")!;
  assert.deepEqual([done.done, done.late], [true, false]);
});

test("to-do pribadi: tambah, validasi, centang, hapus, dan tertutup bagi orang lain", () => {
  const { db, ana, budi } = seed();
  assert.deepEqual(addTodo(db, ana, "  Kirim   invoice  ", "2026-12-20"), { ok: true });
  assert.deepEqual(addTodo(db, ana, "Tanpa tanggal", null), { ok: true });
  assert.deepEqual(addTodo(db, ana, "Lebih awal", "2026-12-01"), { ok: true });
  assert.equal(addTodo(db, ana, "   ", null).ok, false);
  assert.equal(addTodo(db, ana, null, null).ok, false);
  assert.equal(addTodo(db, ana, "Tanggal salah", "2026-02-30").ok, false);
  assert.equal(addTodo(db, ana, "Tanggal salah", "besok").ok, false);

  let l = listTodos(db, ana);
  assert.deepEqual(l.open.map((t) => [t.title, t.due_date]), [["Lebih awal", "2026-12-01"], ["Kirim invoice", "2026-12-20"], ["Tanpa tanggal", null]]);
  assert.deepEqual(listTodos(db, budi), { open: [], done: [] });

  const id = l.open[0].id;
  assert.equal(toggleTodo(db, budi, id), false, "orang lain tidak bisa mencentang");
  assert.equal(deleteTodo(db, budi, id), false, "orang lain tidak bisa menghapus");
  assert.equal(listTodos(db, ana).open.length, 3);

  assert.equal(toggleTodo(db, ana, id), true);
  l = listTodos(db, ana);
  assert.deepEqual([l.open.length, l.done.map((t) => t.title)], [2, ["Lebih awal"]]);
  assert.equal(toggleTodo(db, ana, id), true, "centang bisa dibatalkan");
  assert.equal(listTodos(db, ana).open.length, 3);

  // Yang selesai lebih dari seminggu lalu tidak lagi ditampilkan (barisnya tetap ada).
  toggleTodo(db, ana, id);
  db.prepare("UPDATE todos SET done_at=datetime('now','-8 days') WHERE id=?").run(id);
  assert.deepEqual(listTodos(db, ana).done, []);

  assert.equal(deleteTodo(db, ana, l.open[0].id), true);
  assert.equal(deleteTodo(db, ana, 9999), false);
  // Menghapus akun ikut menghapus to-do miliknya.
  db.prepare("DELETE FROM users WHERE id=?").run(ana);
  assert.equal(db.prepare("SELECT COUNT(*) FROM todos").pluck().get(), 0);
});
