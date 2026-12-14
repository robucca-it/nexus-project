import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { BACKUP_KEEP_DAYS, backupIfDue, backupKey, backupStatus, fetchBackup, runBackup } from "../lib/backup.ts";
import { openDb, type DB } from "../lib/db.ts";
import { createStore, StoreError, type ObjectStore } from "../lib/storage.ts";
import { addDays } from "../lib/util.ts";

const CFG = { bucket: "narta", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "rahasia-jangan-bocor", region: "auto" };

type Bucket = { objects: Map<string, { body: Buffer; type: string; disposition: string }>; failPut: boolean; store: ObjectStore; close: () => Promise<void> };

/** Bucket tiruan lewat HTTP sungguhan, supaya put/get/head/remove diuji bersama penanda tangannya. */
async function bucket(): Promise<Bucket> {
  const objects: Bucket["objects"] = new Map();
  const b = { objects, failPut: false } as Bucket;
  const server = http.createServer((req, res) => {
    const key = req.url!.replace(/^\/narta\//, "");
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      if (!/^AWS4-HMAC-SHA256 /.test(req.headers.authorization ?? "")) return void res.writeHead(403).end();
      const o = objects.get(key);
      if (req.method === "PUT") {
        if (b.failPut) return void res.writeHead(403).end();
        objects.set(key, { body: Buffer.concat(chunks), type: String(req.headers["content-type"]), disposition: String(req.headers["content-disposition"]) });
        return void res.writeHead(200).end();
      }
      if (req.method === "DELETE") return void (objects.delete(key), res.writeHead(204).end());
      if (!o) return void res.writeHead(404).end();
      res.writeHead(200, { "content-length": String(o.body.length) });
      res.end(req.method === "HEAD" ? undefined : o.body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  b.store = createStore({ ...CFG, endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}` });
  b.close = () => new Promise((r) => server.close(() => r()));
  return b;
}

function workDb(): { db: DB; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "narta-uji-"));
  const db = openDb(path.join(dir, "app.db"));
  db.prepare("INSERT INTO clients (name) VALUES ('Klien Satu'), ('Klien Dua')").run();
  return { db, dir };
}
const tmpLeft = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith("narta-backup-"));
const NOW = new Date("2026-12-14T05:00:00Z"); // 12.00 WIB

test("runBackup: salinan utuh di bucket, bisa dibuka lagi, salinan tua dibuang", async () => {
  const b = await bucket();
  const { db, dir } = workDb();
  const junk = { body: Buffer.from("x"), type: "", disposition: "" };
  const keepNewest = backupKey(addDays("2026-12-14", -(BACKUP_KEEP_DAYS - 1)));
  const dropFirst = backupKey(addDays("2026-12-14", -BACKUP_KEEP_DAYS));
  const dropLater = backupKey(addDays("2026-12-14", -(BACKUP_KEEP_DAYS + 13)));
  for (const k of [keepNewest, dropFirst, dropLater, "projects/1/abc"]) b.objects.set(k, junk);
  const before = tmpLeft().length;
  try {
    const r = await runBackup(db, b.store, NOW);
    assert.deepEqual({ key: r.key, date: r.date }, { key: "backups/db-2026-12-14", date: "2026-12-14" });
    const o = b.objects.get(r.key)!;
    assert.equal(o.body.length, r.bytes);
    assert.equal(o.type, "application/gzip");
    assert.match(o.disposition, /filename="narta-ops-2026-12-14\.db\.gz"/);
    // Isi objek adalah file SQLite utuh dengan data yang sama.
    const restored = path.join(dir, "cek.db");
    fs.writeFileSync(restored, zlib.gunzipSync(o.body));
    const copy = new Database(restored, { readonly: true });
    assert.deepEqual(copy.prepare("SELECT name FROM clients ORDER BY id").pluck().all(), ["Klien Satu", "Klien Dua"]);
    copy.close();
    assert.ok(b.objects.has(keepNewest), "salinan dalam masa simpan tetap ada");
    assert.ok(!b.objects.has(dropFirst) && !b.objects.has(dropLater), "salinan di luar masa simpan dihapus");
    assert.ok(b.objects.has("projects/1/abc"), "berkas proyek tidak disentuh");
    assert.equal(tmpLeft().length, before, "file sementara dibersihkan");
  } finally {
    db.close();
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runBackup: tanggal mengikuti WIB dan backup kedua di hari yang sama menimpa yang pertama", async () => {
  const b = await bucket();
  const { db, dir } = workDb();
  try {
    // 14 Des 17.30 UTC = 15 Des 00.30 WIB.
    assert.equal((await runBackup(db, b.store, new Date("2026-12-14T17:30:00Z"))).key, "backups/db-2026-12-15");
    db.prepare("INSERT INTO clients (name) VALUES ('Klien Tiga')").run();
    await runBackup(db, b.store, new Date("2026-12-14T18:30:00Z"));
    assert.equal([...b.objects.keys()].filter((k) => k.startsWith("backups/")).length, 1);
    const out = path.join(dir, "pulih.db");
    await fetchBackup(b.store, "2026-12-15", out);
    const copy = new Database(out, { readonly: true });
    assert.equal(copy.prepare("SELECT COUNT(*) FROM clients").pluck().get(), 3);
    copy.close();
  } finally {
    db.close();
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("runBackup: unggahan ditolak = gagal dengan jelas, tanpa sisa file sementara", async () => {
  const b = await bucket();
  const { db, dir } = workDb();
  const before = tmpLeft().length;
  b.failPut = true;
  try {
    await assert.rejects(runBackup(db, b.store, NOW), StoreError);
    assert.equal(b.objects.size, 0);
    assert.equal(tmpLeft().length, before);
  } finally {
    db.close();
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("fetchBackup: tidak menimpa file, menolak tanggal tanpa backup dan isi rusak", async () => {
  const b = await bucket();
  const { db, dir } = workDb();
  try {
    await runBackup(db, b.store, NOW);
    const out = path.join(dir, "pulih.db");
    assert.ok((await fetchBackup(b.store, "2026-12-14", out)).bytes > 0);
    await assert.rejects(fetchBackup(b.store, "2026-12-14", out), /EEXIST/, "file yang sudah ada tidak ditimpa");
    await assert.rejects(fetchBackup(b.store, "2026-12-01", path.join(dir, "a.db")), /Tidak ada backup untuk tanggal 2026-12-01/);
    await assert.rejects(fetchBackup(b.store, "../x", path.join(dir, "b.db")), /YYYY-MM-DD/);
    b.objects.set(backupKey("2026-12-02"), { body: zlib.gzipSync(Buffer.alloc(8192, 7)), type: "", disposition: "" });
    const bad = path.join(dir, "rusak.db");
    await assert.rejects(fetchBackup(b.store, "2026-12-02", bad));
    assert.ok(!fs.existsSync(bad), "hasil rusak tidak ditinggalkan");
  } finally {
    db.close();
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("backupIfDue: sekali per hari WIB, kegagalan dicatat dan dicoba lagi", async () => {
  const b = await bucket();
  const { db, dir } = workDb();
  try {
    assert.deepEqual(backupStatus(db), { lastDate: null, lastAt: null, lastBytes: null, error: null, errorAt: null });
    b.failPut = true;
    assert.equal(await backupIfDue(db, b.store, NOW), "failed");
    let s = backupStatus(db);
    assert.equal(s.lastDate, null);
    assert.match(s.error ?? "", /PUT 403/);
    assert.equal(s.errorAt, NOW.toISOString());

    b.failPut = false;
    const later = new Date("2026-12-14T06:00:00Z");
    assert.equal(await backupIfDue(db, b.store, later), "done");
    s = backupStatus(db);
    assert.deepEqual({ lastDate: s.lastDate, lastAt: s.lastAt, error: s.error }, { lastDate: "2026-12-14", lastAt: later.toISOString(), error: null });
    assert.equal(s.lastBytes, b.objects.get("backups/db-2026-12-14")!.body.length);

    assert.equal(await backupIfDue(db, b.store, new Date("2026-12-14T16:59:00Z")), "skipped", "masih 14 Des di WIB");
    assert.equal(await backupIfDue(db, b.store, new Date("2026-12-14T17:01:00Z")), "done", "sudah 15 Des di WIB");
    assert.ok(b.objects.has("backups/db-2026-12-15"));

    // Dua panggilan bersamaan: hanya satu yang bekerja.
    const next = new Date("2026-12-16T01:00:00Z");
    assert.deepEqual((await Promise.all([backupIfDue(db, b.store, next), backupIfDue(db, b.store, next)])).sort(), ["done", "skipped"]);
  } finally {
    db.close();
    await b.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
