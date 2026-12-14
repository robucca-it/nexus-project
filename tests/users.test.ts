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

test("foto profil: hanya PNG/JPG/WebP asli, ukuran dibatasi, versi berubah, hapus bersih", async () => {
  const { MAX_AVATAR_BYTES, avatarUrl, getAvatar, removeAvatar, saveAvatar, sniffImage } = await import("../lib/avatars.ts");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
  assert.equal(sniffImage(png), "image/png");
  assert.equal(sniffImage(jpg), "image/jpeg");
  assert.equal(sniffImage(webp), "image/webp");
  const enc = new TextEncoder();
  for (const bad of ['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', "<html><body>x</body></html>", "GIF89a......"]) {
    assert.equal(sniffImage(enc.encode(bad)), null, bad);
  }

  const db = openDb(":memory:");
  const u = createUser(db, { name: "Rina", email: "rina@x.id", agency: "NRT", role: "staff" }, PW);
  assert.ok(u.ok);
  const ver = () => (db.prepare("SELECT avatar FROM users WHERE id=?").get(u.id) as { avatar: string | null }).avatar;
  assert.equal(avatarUrl(u.id, ver()), null, "belum ada foto: inisial");

  assert.equal(saveAvatar(db, u.id, enc.encode("<svg></svg>          ")).ok, false);
  assert.equal(saveAvatar(db, u.id, new Uint8Array(0)).ok, false);
  const big = new Uint8Array(MAX_AVATAR_BYTES + 1); big.set(png);
  assert.equal(saveAvatar(db, u.id, big).ok, false, "terlalu besar");
  assert.equal(saveAvatar(db, 9999, png).ok, false, "user tidak ada");
  assert.equal(ver(), null, "penolakan tidak mengubah apa pun");

  assert.ok(saveAvatar(db, u.id, png, 1000).ok);
  const v1 = ver();
  assert.equal(getAvatar(db, u.id)?.mime, "image/png");
  assert.ok(saveAvatar(db, u.id, jpg, 2000).ok, "ganti foto");
  assert.notEqual(ver(), v1, "versi berubah supaya cache browser diperbarui");
  assert.equal(getAvatar(db, u.id)?.mime, "image/jpeg");
  assert.equal(avatarUrl(u.id, ver()), `/avatar/${u.id}?v=${ver()}`);

  removeAvatar(db, u.id);
  assert.equal(ver(), null);
  assert.equal(getAvatar(db, u.id), undefined);

  assert.ok(saveAvatar(db, u.id, png).ok);
  db.prepare("DELETE FROM users WHERE id=?").run(u.id);
  assert.equal(getAvatar(db, u.id), undefined, "foto ikut terhapus bersama user");
});

test("foto profil: latar polos yang tersambung ke tepi jadi transparan, isi di dalam tetap", async () => {
  const { cutout } = await import("../lib/avatarCutout.ts");
  // 20x20 putih, kotak gelap 8x8 di (6,6) dengan satu titik putih di tengahnya (seperti putih mata).
  const w = 20, h = 20, px = new Uint8ClampedArray(w * h * 4).fill(255);
  const set = (x: number, y: number, v: number) => { const i = (y * w + x) * 4; px[i] = px[i + 1] = px[i + 2] = v; };
  for (let y = 6; y < 14; y++) for (let x = 6; x < 14; x++) set(x, y, 40);
  set(9, 9, 255);
  const box = cutout(px, w, h)!;
  const alpha = (x: number, y: number) => px[(y * w + x) * 4 + 3];
  assert.equal(alpha(0, 0), 0, "latar dihapus");
  assert.equal(alpha(9, 9), 255, "putih di dalam karakter tetap");
  assert.equal(alpha(7, 7), 255);
  assert.ok(box.side >= 8 && box.side <= 10, `kotak pas di karakter (${box.side})`);
  assert.ok(box.x <= 6 && box.x + box.side >= 14 && box.y <= 6 && box.y + box.side >= 14);

  // Foto biasa (tanpa latar polos luas) tidak diubah.
  const photo = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { photo[i * 4] = (i * 37) % 256; photo[i * 4 + 1] = (i * 91) % 256; photo[i * 4 + 2] = (i * 13) % 256; photo[i * 4 + 3] = 255; }
  const before = photo.slice();
  cutout(photo, w, h);
  assert.deepEqual(photo, before);
});
