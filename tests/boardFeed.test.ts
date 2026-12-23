import test from "node:test";
import assert from "node:assert/strict";
import { createProject, openDb } from "../lib/db.ts";
import { boardFeed } from "../lib/moodboard.ts";

test("isi moodboard: urut waktu, hari dan jam WIB, foto pengirim", () => {
  const db = openDb(":memory:");
  const user = (name: string, avatar: string | null) =>
    Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role, avatar) VALUES (?, ?, 'x', 'WPB', 'staff', ?)").run(name, `${name}@test.id`, avatar).lastInsertRowid);
  const ana = user("Ana", "v1"), budi = user("Budi", null);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Vila", kind: "proyek", year: 2026 }).id;
  db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, params, est_usd, status, error, board, request, created_at, finished_at) VALUES (?,?,'image','x','p','{\"ratio\":\"4:3\"}',0,'failed','Ditolak',1,'Fasad','2026-12-01 17:05:00','2026-12-01 17:06:30')").run(p, budi);
  db.prepare("INSERT INTO moodboard_notes (project_id, title, created_by, created_at) VALUES (?,?,?,?)").run(p, "Atap landai", ana, "2026-12-01 16:59:00");

  const [note, gen] = boardFeed(db, p);
  assert.deepEqual([note.t, note.authorId, note.author, note.day, note.time], ["note", ana, "Ana", "2026-12-01", "23:59"]);
  assert.match(note.photo ?? "", new RegExp(`/avatar/${ana}\\b.*v1`));
  // 17.05 UTC sudah hari berikutnya di WIB: pemisah hari di ruang chat mengikuti WIB.
  assert.deepEqual([gen.t, gen.authorId, gen.photo, gen.day, gen.time], ["gen", budi, null, "2026-12-02", "00:05"]);
  assert.ok(gen.t === "gen");
  assert.deepEqual([gen.finishedTime, gen.ratio, gen.request], ["00:06", "4:3", "Fasad"]);
});
