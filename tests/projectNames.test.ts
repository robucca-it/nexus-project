import { test } from "node:test";
import assert from "node:assert/strict";
import { createProject, openDb } from "../lib/db.ts";
import { hideCodes } from "../lib/projectNames.ts";
import { chatMessages } from "../lib/assistant.ts";
import { chatActions } from "../lib/assistantActions.ts";
import { chatChanges } from "../lib/assistantChanges.ts";

function seed() {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "SMM $& Kopi", kind: "retainer", year: 2026 }).code;
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).code;
  return { db, nrt, wpb };
}

test("kode proyek diganti nama proyek, tanpa menyebut nama dua kali", () => {
  const { db, nrt, wpb } = seed();
  assert.equal(hideCodes(db, null, `Tugas di ${wpb} dan ${wpb.toLowerCase()}.`), "Tugas di Kafe Baru dan Kafe Baru.");
  for (const t of [`${wpb} · Kafe Baru`, `${wpb}: Kafe Baru`, `${wpb} (Kafe Baru)`, `Kafe Baru (${wpb})`, `Kafe Baru · ${wpb}`]) assert.equal(hideCodes(db, null, t), "Kafe Baru", t);
  assert.equal(hideCodes(db, null, nrt), "SMM $& Kopi", "judul dipakai apa adanya");
});

test("nomor invoice dan teks lain tidak berubah", () => {
  const { db } = seed();
  for (const t of ["Invoice WPB-INV-0025-2026 lunas", "NRT dan WPB", "XNRT-2026-001"]) assert.equal(hideCodes(db, null, t), t);
});

test("nama proyek divisi lain dan proyek yang sudah dihapus tidak dibuka", () => {
  const { db, nrt, wpb } = seed();
  assert.equal(hideCodes(db, "NRT", `${nrt}, ${wpb}, WPB-2026-1001`), "SMM $& Kopi, proyek lain, proyek lain");
});

test("data lama yang menyimpan kode: jawaban Sora dan kartu tampil dengan nama proyek, pesan pengguna tetap", () => {
  const { db, nrt } = seed();
  const pid = db.prepare("SELECT id FROM projects WHERE code=?").pluck().get(nrt) as number;
  const u = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('A','a@x.id','x','NRT','staff')").run().lastInsertRowid);
  const chat = Number(db.prepare("INSERT INTO assistant_chats (title, created_by) VALUES ('Ide', ?)").run(u).lastInsertRowid);
  const say = (role: string) => Number(db.prepare("INSERT INTO assistant_messages (chat_id, role, body) VALUES (?, ?, ?)").run(chat, role, `Cek ${nrt}`).lastInsertRowid);
  const mid = say("user");
  say("assistant");
  db.prepare("INSERT INTO assistant_actions (chat_id, message_id, project_id, kind, input, summary, created_by) VALUES (?, ?, ?, 'laporan', '{}', ?, ?)").run(chat, mid, pid, `Laporan · ${nrt}`, u);
  db.prepare("INSERT INTO assistant_changes (chat_id, message_id, agency, owner_only, kind, payload, summary, detail, created_by) VALUES (?, ?, 'NRT', 0, 'x', '{}', ?, ?, ?)").run(chat, mid, `Ubah proyek ${nrt}: SMM $& Kopi`, `Proyek: ${nrt}`, u);
  assert.deepEqual(chatMessages(db, { id: u, agency: "NRT" }, chat).map((m) => m.body), [`Cek ${nrt}`, "Cek SMM $& Kopi"]);
  assert.equal(chatActions(db, chat)[0].summary, "Laporan · SMM $& Kopi");
  const [c] = chatChanges(db, chat);
  assert.deepEqual([c.summary, c.detail], ["Ubah proyek SMM $& Kopi", "Proyek: SMM $& Kopi"]);
});
