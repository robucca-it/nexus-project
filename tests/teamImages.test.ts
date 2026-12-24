import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import assert from "./assertId.ts";
import { createProject, openDb, type DB } from "../lib/db.ts";
import { MAX_IMAGES_PER_MESSAGE, MAX_PUT_BYTES } from "../lib/config.ts";
import { deleteProject } from "../lib/projectDelete.ts";
import { StoreError, type ObjectStore } from "../lib/storage.ts";
import { openRoom, recallMessage, roomMessages, sendTeamMessage } from "../lib/teamChat.ts";
import { beginImage, checkImages, imageFor, removeTeamImage, sweepUnsentImages } from "../lib/teamImages.ts";

function fakeStore() {
  const objects = new Map<string, number>();
  const state = { down: false };
  const store = {
    async presignPut(key: string, o: { mime: string }) { return { url: `https://bucket.test/${key}`, headers: { "content-type": o.mime } }; },
    async head(key: string) { if (state.down) throw new StoreError("down"); const s = objects.get(key); return s === undefined ? null : { size: s }; },
    async remove(key: string) { if (state.down) throw new StoreError("down"); objects.delete(key); },
  } as unknown as ObjectStore;
  return { store, objects, state };
}

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: "NRT" | "WPB" | "ALL") => ({
    id: Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?,?,?,?,'staff')").run(name, `${name}@x.id`, "x", agency).lastInsertRowid), agency,
  });
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const project = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 });
  return { db, wira: user("Wira", "WPB"), budi: user("Budi", "WPB"), nadia: user("Nadia", "NRT"), project, ...fakeStore() };
}
const foto = { name: "denah.jpg", mime: "image/jpeg", size: 1000, width: 4000, height: 3000, thumb: true };
const keys = (db: DB, id: number) => db.prepare("SELECT object_key, thumb_key FROM team_images WHERE id=?").get(id) as { object_key: string; thumb_key: string | null };

async function uploaded(s: ReturnType<typeof seed>, who: { id: number; agency: "NRT" | "WPB" | "ALL" }, key: string, o: Partial<typeof foto> = {}) {
  const r = await beginImage(s.db, s.store, { room: openRoom(who, key)!, userId: who.id, ...foto, ...o });
  assert.ok(r.ok);
  const k = keys(s.db, r.id);
  s.objects.set(k.object_key, 1000);
  if (k.thumb_key) s.objects.set(k.thumb_key, 50);
  return r.id;
}

test("gambar chat: diunggah, dikirim tanpa teks, lalu hanya anggota ruang yang bisa membukanya", async () => {
  const s = seed();
  const room = openRoom(s.wira, "WPB")!;
  const id = await uploaded(s, s.wira, "WPB");
  assert.match(keys(s.db, id).object_key, /^chat\/[0-9a-f]{32}$/);
  assert.equal(imageFor(s.db, s.wira, id), null, "belum terkirim: belum bisa dibuka");
  assert.deepEqual(await checkImages(s.db, s.store, s.wira.id, room, [id]), { ok: true, sentAs: null });
  const sent = sendTeamMessage(s.db, s.wira.id, room, "", [id]);
  assert.ok(sent.ok);
  assert.deepEqual(sent.message.images, [{ id, name: "denah.jpg", width: 4000, height: 3000, thumb: true }]);
  assert.deepEqual(roomMessages(s.db, s.budi.id, room).map((x) => [x.body, x.images.length]), [["", 1]]);
  assert.ok(imageFor(s.db, s.budi, id));
  assert.equal(imageFor(s.db, s.nadia, id), null, "divisi lain tidak bisa membuka");
  assert.deepEqual(await checkImages(s.db, s.store, s.wira.id, room, [id]), { ok: true, sentAs: sent.message.id }, "kirim ulang tidak membuat pesan kedua");
});

test("gambar chat: tanpa batas ukuran dari aplikasi, hanya batas penyimpanan; jenis file diperiksa", async () => {
  const s = seed();
  const room = openRoom(s.wira, "all")!;
  const begin = (o: Partial<typeof foto>) => beginImage(s.db, s.store, { room, userId: s.wira.id, ...foto, ...o });
  assert.ok((await begin({ size: 2 * 1024 ** 3 })).ok);
  assert.ok((await begin({ size: MAX_PUT_BYTES })).ok);
  const bad = async (o: Partial<typeof foto>) => { const r = await begin(o); return r.ok ? "ok" : r.error; };
  assert.match(await bad({ size: MAX_PUT_BYTES + 1 }), /5 GB/);
  assert.match(await bad({ size: 0 }), /kosong/);
  assert.match(await bad({ mime: "image/svg+xml" }), /JPG, PNG/);
  assert.match(await bad({ mime: "application/pdf" }), /JPG, PNG/);
});

test("gambar chat: gambar milik orang lain, ruang lain, belum sampai, atau terlalu banyak ditolak", async () => {
  const s = seed();
  const wpb = openRoom(s.wira, "WPB")!;
  const all = openRoom(s.wira, "all")!;
  const id = await uploaded(s, s.wira, "WPB");
  const err = async (who: { id: number }, room: typeof wpb, ids: number[]) => { const r = await checkImages(s.db, s.store, who.id, room, ids); return r.ok ? "ok" : r.error; };
  assert.match(await err(s.budi, wpb, [id]), /tidak ditemukan/);
  assert.match(await err(s.wira, all, [id]), /tidak ditemukan/);
  assert.match(await err(s.wira, wpb, [id, id]), /tidak ditemukan/);
  assert.match(await err(s.wira, wpb, Array.from({ length: MAX_IMAGES_PER_MESSAGE + 1 }, (_, i) => i + 1)), /Maksimal/);
  assert.equal(sendTeamMessage(s.db, s.budi.id, wpb, "titip", [id]).ok, false);
  assert.equal(s.db.prepare("SELECT COUNT(*) FROM team_messages").pluck().get(), 0, "pesannya ikut batal");
  assert.equal(s.db.prepare("SELECT message_id FROM team_images WHERE id=?").pluck().get(id), null);
  s.objects.delete(keys(s.db, id).thumb_key!);
  assert.equal(await err(s.wira, wpb, [id]), "ok");
  assert.equal(keys(s.db, id).thumb_key, null, "versi kecil tidak sampai: pakai aslinya");
  s.objects.set(keys(s.db, id).object_key, 999);
  assert.match(await err(s.wira, wpb, [id]), /belum tersimpan/);
});

test("gambar chat: yang tidak jadi dikirim disapu setelah sehari, yang terkirim tidak", async () => {
  const s = seed();
  const sent = await uploaded(s, s.wira, "all");
  assert.ok(sendTeamMessage(s.db, s.wira.id, openRoom(s.wira, "all")!, "ini", [sent]).ok);
  const old = await uploaded(s, s.wira, "all");
  const fresh = await uploaded(s, s.wira, "all");
  s.db.prepare("UPDATE team_images SET created_at=datetime('now','-2 days') WHERE id IN (?,?)").run(sent, old);
  s.state.down = true;
  await assert.rejects(removeTeamImage(s.db, s.store, old), StoreError);
  s.state.down = false;
  assert.equal(await sweepUnsentImages(s.db, s.store), 1);
  assert.deepEqual(s.db.prepare("SELECT id FROM team_images ORDER BY id").pluck().all(), [sent, fresh]);
  assert.equal(s.objects.size, 4);
});

test("gambar chat: hapus proyek ikut menghapus gambar ruang proyek itu dari penyimpanan", async () => {
  const s = seed();
  // Ruang per proyek sudah ditutup; gambar lamanya masih ada di penyimpanan sampai proyeknya dihapus.
  const mid = s.db.prepare("INSERT INTO team_messages (scope, project_id, user_id, body) VALUES ('project',?,?,'')").run(s.project.id, s.wira.id).lastInsertRowid;
  const [sent, unsent] = [await uploaded(s, s.wira, "WPB"), await uploaded(s, s.wira, "WPB")];
  s.db.prepare("UPDATE team_images SET scope='project', project_id=? WHERE id IN (?,?)").run(s.project.id, sent, unsent);
  s.db.prepare("UPDATE team_images SET message_id=? WHERE id=?").run(mid, sent);
  assert.equal(imageFor(s.db, s.wira, sent), null, "ruangnya sudah ditutup");
  await uploaded(s, s.wira, "all");
  assert.equal((await deleteProject(s.db, null, s.project.id, s.project.code)).ok, false, "tanpa penyimpanan, proyek tidak dihapus");
  assert.ok((await deleteProject(s.db, s.store, s.project.id, s.project.code)).ok);
  assert.equal(s.objects.size, 2, "gambar ruang lain tetap ada");
  assert.equal(s.db.prepare("SELECT COUNT(*) FROM team_images").pluck().get(), 1);
});

test("gambar chat: pesan ditarik, gambarnya langsung tertutup lalu objeknya dihapus walau penyimpanan sempat mati", async () => {
  const s = seed();
  const room = openRoom(s.wira, "WPB")!;
  const [id, other] = [await uploaded(s, s.wira, "WPB"), await uploaded(s, s.wira, "WPB")];
  const sent = sendTeamMessage(s.db, s.wira.id, room, "denah", [id]);
  const keep = sendTeamMessage(s.db, s.wira.id, room, "", [other]);
  assert.ok(sent.ok && keep.ok);
  assert.equal(recallMessage(s.db, s.budi, sent.message.id), null);
  assert.ok(imageFor(s.db, s.budi, id), "gagal ditarik orang lain: gambarnya tidak tersentuh");

  assert.equal(recallMessage(s.db, s.wira, sent.message.id)?.images, 1);
  assert.deepEqual([imageFor(s.db, s.wira, id), imageFor(s.db, s.budi, id)], [null, null]);
  assert.deepEqual(roomMessages(s.db, s.budi.id, room).map((x) => x.images.length), [0, 1]);
  assert.equal((await checkImages(s.db, s.store, s.wira.id, room, [id])).ok, false, "tidak bisa dikirim lagi");

  s.state.down = true;
  assert.equal(await sweepUnsentImages(s.db, s.store), 0);
  s.state.down = false;
  assert.equal(await sweepUnsentImages(s.db, s.store), 1, "dicoba lagi di sapuan berikutnya");
  assert.equal(s.objects.size, 2, "yang tersisa hanya gambar pesan lain");
  assert.ok(imageFor(s.db, s.budi, other));
});

test("migrasi: tabel pesan lama dilonggarkan tanpa kehilangan isi", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "narta-")), "lama.db");
  const old = new Database(file);
  old.pragma("foreign_keys = OFF"); // tabel projects belum ada di database contoh ini
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'staff', agency TEXT NOT NULL DEFAULT 'ALL', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE team_messages (
      id INTEGER PRIMARY KEY,
      scope TEXT NOT NULL CHECK (scope IN ('all','NRT','WPB','project')),
      project_id INTEGER REFERENCES projects(id) ON DELETE CASCADE,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK ((scope = 'project') = (project_id IS NOT NULL))
    );
    CREATE INDEX team_messages_room ON team_messages(scope, project_id, id);
    INSERT INTO users (name, email, password_hash) VALUES ('A','a@x.id','x');
    INSERT INTO team_messages (id, scope, user_id, body) VALUES (7, 'all', 1, 'halo lama');`);
  old.close();
  openDb(file).close();
  const db = openDb(file); // kedua kali: tidak ada yang berubah
  assert.deepEqual(db.prepare("SELECT id, body, recalled_at FROM team_messages").all(), [{ id: 7, body: "halo lama", recalled_at: null }]);
  db.prepare("INSERT INTO team_messages (scope, body) VALUES ('all','')").run();
  assert.throws(() => db.prepare("INSERT INTO team_messages (scope, body) VALUES ('all',?)").run("x".repeat(4001)));
  assert.equal(db.prepare("SELECT COUNT(*) FROM sqlite_master WHERE type='index' AND name='team_messages_room'").pluck().get(), 1);
  assert.match(db.prepare("SELECT sql FROM sqlite_master WHERE name='team_images'").pluck().get() as string, /REFERENCES team_messages\(id\)/);
  assert.equal(db.pragma("foreign_keys", { simple: true }), 1);
  db.close();
});
