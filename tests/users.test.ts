import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "../lib/db.ts";
import { readSession, signSession, verifyPassword } from "../lib/password.ts";
import { createUser, deleteUser, setPassword, updateUser } from "../lib/users.ts";

const PW = "password-awal-1";

test("karyawan: tambah, validasi, email unik", async () => {
  const db = openDb(":memory:");
  const r = createUser(db, { name: " Rina ", email: "Rina@Studio.ID", agency: "NRT", role: "staff" }, PW);
  assert.ok(r.ok);
  const row = db.prepare("SELECT name, email, password_hash FROM users").get() as { name: string; email: string; password_hash: string };
  assert.equal(row.name, "Rina");
  assert.equal(row.email, "rina@studio.id");
  assert.ok(await verifyPassword(PW, row.password_hash));
  assert.equal(createUser(db, { name: "X", email: "rina@studio.id", agency: "NRT", role: "staff" }, PW).ok, false, "email ganda");
  assert.equal(createUser(db, { name: "X", email: "bukan-email", agency: "NRT", role: "staff" }, PW).ok, false);
  assert.equal(createUser(db, { name: "X", email: "x@y.id", agency: "XYZ", role: "staff" }, PW).ok, false);
  assert.equal(createUser(db, { name: "X", email: "x@y.id", agency: "NRT", role: "boss" }, PW).ok, false);
  assert.equal(createUser(db, { name: "X", email: "x@y.id", agency: "NRT", role: "staff" }, "pendek").ok, false);
});

test("karyawan: selalu ada minimal satu super admin; tidak bisa hapus diri sendiri", () => {
  const db = openDb(":memory:");
  const boss = createUser(db, { name: "Bos", email: "bos@x.id", agency: "ALL", role: "admin" }, PW);
  const staf = createUser(db, { name: "Staf", email: "staf@x.id", agency: "WPB", role: "staff" }, PW);
  assert.ok(boss.ok && staf.ok);
  assert.equal(updateUser(db, boss.id, { name: "Bos", email: "bos@x.id", agency: "NRT", role: "admin" }).ok, false, "super admin terakhir tidak boleh diturunkan");
  assert.equal(deleteUser(db, staf.id, boss.id).ok, false, "super admin terakhir tidak boleh dihapus");
  assert.equal(deleteUser(db, boss.id, boss.id).ok, false, "hapus diri sendiri");
  // Setelah ada super admin kedua, yang pertama boleh diturunkan.
  assert.ok(updateUser(db, staf.id, { name: "Staf", email: "staf@x.id", agency: "ALL", role: "admin" }).ok);
  assert.ok(updateUser(db, boss.id, { name: "Bos", email: "bos@x.id", agency: "NRT", role: "staff" }).ok);
  assert.equal(updateUser(db, 9999, { name: "A", email: "a@x.id", agency: "NRT", role: "staff" }).ok, false);
});

test("karyawan: hapus melepas lead dan tugas, tidak menghapus data proyek", () => {
  const db = openDb(":memory:");
  const boss = createUser(db, { name: "Bos", email: "bos@x.id", agency: "ALL", role: "admin" }, PW);
  const staf = createUser(db, { name: "Staf", email: "staf@x.id", agency: "NRT", role: "staff" }, PW);
  assert.ok(boss.ok && staf.ok);
  db.prepare("INSERT INTO leads (client_name, owner_id) VALUES ('L', ?)").run(staf.id);
  const c = db.prepare("INSERT INTO clients (name) VALUES ('K')").run().lastInsertRowid;
  const p = db.prepare("INSERT INTO projects (code, agency, client_id, title, kind) VALUES ('NRT-2026-001','NRT',?,'T','proyek')").run(c).lastInsertRowid;
  db.prepare("INSERT INTO tasks (project_id, title, assignee_id) VALUES (?, 't', ?)").run(p, staf.id);
  assert.ok(deleteUser(db, boss.id, staf.id).ok);
  assert.equal(db.prepare("SELECT owner_id FROM leads").pluck().get(), null);
  assert.equal(db.prepare("SELECT assignee_id FROM tasks").pluck().get(), null);
  assert.equal(db.prepare("SELECT COUNT(*) FROM users WHERE id=?").pluck().get(staf.id), 0);
});

test("ganti password memutus sesi lama", async () => {
  const db = openDb(":memory:");
  const u = createUser(db, { name: "A", email: "a@x.id", agency: "NRT", role: "staff" }, PW);
  assert.ok(u.ok);
  const secret = "s".repeat(32);
  const ttl = 3600;
  const t0 = 1_800_000_000_000;
  const old = readSession(signSession(u.id, ttl, secret, t0), secret, t0)!;
  assert.ok(setPassword(db, u.id, "password-baru-12", t0 + 5000).ok);
  const after = db.prepare("SELECT sessions_valid_after, password_hash FROM users WHERE id=?").get(u.id) as { sessions_valid_after: number; password_hash: string };
  // Aturan di currentUser(): sesi ditolak jika (exp - ttl) < sessions_valid_after.
  assert.ok(old.exp - ttl < after.sessions_valid_after, "sesi lama ditolak");
  const fresh = readSession(signSession(u.id, ttl, secret, t0 + 6000), secret, t0 + 6000)!;
  assert.ok(fresh.exp - ttl >= after.sessions_valid_after, "sesi baru diterima");
  assert.ok(await verifyPassword("password-baru-12", after.password_hash));
  assert.equal(setPassword(db, u.id, "pendek").ok, false);
  assert.equal(setPassword(db, 9999, "password-baru-12").ok, false);
});

test("foto profil: hanya id ikon dari daftar, bawaan stabil per nama, file SVG ada", async () => {
  const fs = await import("node:fs");
  const { AVATARS, avatarOf, avatarSrc, defaultAvatar, isAvatar } = await import("../lib/avatars.ts");
  assert.equal(AVATARS.length, 100);
  assert.ok(isAvatar("ungu-22"));
  for (const bad of ["<script>", "", "ungu-26", "merah-01", "../etc/passwd", "pink-1"]) assert.equal(isAvatar(bad), false, bad);
  assert.equal(defaultAvatar("Rina Putri"), defaultAvatar("Rina Putri"));
  assert.match(defaultAvatar("Siapa Saja"), /^(pink|hijau|kuning|ungu)-22$/);
  assert.equal(avatarOf("Rina", "hijau-10"), "hijau-10");
  assert.equal(avatarOf("Rina", "bukan-avatar"), defaultAvatar("Rina"));
  assert.equal(avatarOf("Rina", null), defaultAvatar("Rina"));
  for (const a of AVATARS) assert.ok(fs.existsSync(`public${avatarSrc(a)}`), `file ${a}`);
  const db = openDb(":memory:");
  const cols = (db.prepare("PRAGMA table_info(users)").all() as { name: string }[]).map((c) => c.name);
  assert.ok(cols.includes("avatar"), "kolom avatar dibuat oleh migrasi");
});
