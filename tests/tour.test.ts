import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import { beginUpload, finishUpload, listFiles, removeFile } from "../lib/files.ts";
import type { ObjectStore } from "../lib/storage.ts";
import { createTourShare, defaultSceneTitle, findSharedTour, MAX_PANO_BYTES, removeTourLink, renameScene, revokeTourShare, saveTourLink, sharedSceneKey, tourScenes, tourShare } from "../lib/tour.ts";
import { arrival, backOf, dirOf, lookOf, START, turn } from "../lib/ui/pano360.ts";

function seed() {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'wira@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "WPB", clientId: c, title: "Taman Bermain", kind: "proyek", year: 2026 }).id;
  const objects = new Map<string, number>();
  const store: ObjectStore = {
    async putFile(key: string, path: string, _size: number, o: { mime: string; filename: string }) { return this.put(key, new Uint8Array(readFileSync(path)), o); },
    async presignPut(key) { return { url: `https://bucket.test/${key}`, headers: {} }; },
    async copy() { return false; },
    async presignGet(key) { return `https://bucket.test/${key}`; },
    async head(key) { const size = objects.get(key); return size === undefined ? null : { size }; },
    async remove(key) { objects.delete(key); },
    async put(key, body) { objects.set(key, body.length); },
    async get() { return null; },
    async getRange() { return null; },
  };
  const upload = async (projectId: number, name: string, o: { mime?: string; size?: number; pano?: boolean } = {}) => {
    const size = o.size ?? 10;
    const r = await beginUpload(db, store, { projectId, userId: user, name, mime: o.mime ?? "image/jpeg", size, pano: o.pano ?? true });
    if (!r.ok) return r;
    objects.set(db.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(r.id) as string, size);
    const done = await finishUpload(db, store, r.id);
    return done.ok ? { ok: true as const, id: r.id } : done;
  };
  return { db, user, p1, p2, store, upload };
}

test("panorama tur: hanya gambar, ada batas ukuran, urut unggah, judul dari nama berkas dan bisa diganti", async () => {
  const { db, user, p1, p2, store, upload } = seed();
  assert.equal(defaultSceneTitle("ruang_tamu-lantai-1.JPG"), "ruang tamu lantai 1");
  assert.equal(defaultSceneTitle(".jpg"), "Panorama");
  assert.equal((await upload(p1, "tur.mp4", { mime: "video/mp4" })).ok, false);
  assert.equal((await upload(p1, "pano.gif", { mime: "image/gif" })).ok, false, "GIF bukan format panorama");
  assert.equal((await upload(p1, "raksasa.jpg", { size: MAX_PANO_BYTES + 1 })).ok, false);
  const a = await upload(p1, "ruang_tamu.jpg");
  const b = await upload(p1, "dapur.webp", { mime: "image/webp" });
  assert.ok(a.ok && b.ok);
  assert.ok((await upload(p1, "foto-biasa.jpg", { pano: false })).ok);
  assert.ok((await upload(p2, "taman.jpg")).ok);
  const pending = await beginUpload(db, store, { projectId: p1, userId: user, name: "belum.jpg", mime: "image/jpeg", size: 10, pano: true });
  assert.ok(pending.ok);
  assert.deepEqual(tourScenes(db, p1).map((s) => [s.id, s.title]), [[a.id, "ruang tamu"], [b.id, "dapur"]], "urut unggah; berkas biasa dan yang belum selesai tidak ikut");
  assert.deepEqual(listFiles(db, p1).rows.map((f) => f.pano).sort(), [0, 1, 1], "panorama juga tampil sebagai berkas proyek");

  assert.equal(renameScene(db, p1, a.id, "  ").ok, false);
  assert.equal(renameScene(db, p2, a.id, "Dibajak").ok, false, "lewat proyek lain ditolak");
  assert.ok(renameScene(db, p1, a.id, "  Ruang   tamu  ").ok);
  assert.equal(tourScenes(db, p1)[0].title, "Ruang tamu");
});

test("link klien tur: 14 hari, satu per proyek, hanya panorama proyek itu yang terbuka", async () => {
  const { db, p1, p2, store, upload } = seed();
  const t0 = new Date("2026-12-14T03:00:00Z");
  assert.equal(createTourShare(db, p1, t0).ok, false, "belum ada panorama");
  const a = await upload(p1, "ruang_tamu.jpg");
  const plain = await upload(p1, "kontrak.jpg", { pano: false });
  const other = await upload(p2, "taman.jpg");
  assert.ok(a.ok && plain.ok && other.ok);
  const s = createTourShare(db, p1, t0);
  assert.ok(s.ok);
  assert.equal(tourShare(db, p1, t0)?.token, s.token);
  assert.equal(tourShare(db, p2, t0), null);

  const seen = findSharedTour(db, s.token, t0);
  assert.deepEqual(seen, { project_id: p1, scenes: [{ id: a.id, title: "ruang tamu", links: [] }] }, "nama klien dan proyek tidak ikut");
  assert.match(sharedSceneKey(db, s.token, a.id, t0) ?? "", /^projects\/\d+\/[0-9a-f]{32}$/);
  assert.equal(sharedSceneKey(db, s.token, plain.id, t0), null, "berkas proyek yang bukan panorama tidak terbuka");
  assert.equal(sharedSceneKey(db, s.token, other.id, t0), null, "panorama proyek lain tidak terbuka");
  assert.equal(sharedSceneKey(db, s.token, 1.5, t0), null);
  for (const bad of ["", "x", `${s.token}x`, null, 42]) assert.equal(findSharedTour(db, bad, t0), null);
  assert.ok(findSharedTour(db, s.token, new Date("2026-12-28T02:59:59Z")));
  assert.equal(findSharedTour(db, s.token, new Date("2026-12-28T03:00:00Z")), null, "kedaluwarsa tepat 14 hari");
  assert.equal(tourShare(db, p1, new Date("2026-12-28T03:00:00Z")), null);
  assert.equal(sharedSceneKey(db, s.token, a.id, new Date("2026-12-28T03:00:00Z")), null);

  // Panorama baru langsung ikut tur yang sudah dibagikan; yang dihapus langsung hilang.
  const b = await upload(p1, "dapur.jpg");
  assert.ok(b.ok);
  assert.equal(findSharedTour(db, s.token, t0)?.scenes.length, 2);
  assert.equal(await removeFile(db, store, a.id), true);
  assert.deepEqual(findSharedTour(db, s.token, t0)?.scenes.map((x) => x.id), [b.id]);
  assert.equal(sharedSceneKey(db, s.token, a.id, t0), null);

  const s2 = createTourShare(db, p1, t0);
  assert.ok(s2.ok && s2.token !== s.token);
  assert.equal(findSharedTour(db, s.token, t0), null, "link baru mematikan link lama");
  assert.equal(revokeTourShare(db, p2), false);
  assert.equal(revokeTourShare(db, p1), true);
  assert.equal(findSharedTour(db, s2.token, t0), null);
  assert.equal(sharedSceneKey(db, s2.token, b.id, t0), null);
});

test("titik pindah: berpasangan, bisa digeser, hanya antarpanorama proyek yang sama, hilang bersama panoramanya", async () => {
  const { db, p1, p2, store, upload } = seed();
  const [a, b, c, plain, other] = [await upload(p1, "teras.jpg"), await upload(p1, "kasir.jpg"), await upload(p1, "lounge.jpg"), await upload(p1, "foto.jpg", { pano: false }), await upload(p2, "taman.jpg")];
  assert.ok(a.ok && b.ok && c.ok && plain.ok && other.ok);
  const links = (id: number) => tourScenes(db, p1).find((s) => s.id === id)!.links;

  assert.ok(saveTourLink(db, p1, a.id, b.id, { lon: 300, lat: -8 }).ok);
  assert.deepEqual(links(a.id), [{ to: b.id, lon: 300, lat: -8 }]);
  assert.deepEqual(links(b.id), [{ to: a.id, lon: 120, lat: -8 }], "titik kembali di arah sebaliknya");
  assert.ok(saveTourLink(db, p1, b.id, a.id, { lon: -10, lat: -5 }).ok);
  assert.deepEqual(links(b.id), [{ to: a.id, lon: 350, lat: -5 }]);
  assert.ok(saveTourLink(db, p1, a.id, b.id, { lon: 310, lat: -9 }).ok);
  assert.deepEqual([links(a.id), links(b.id)], [[{ to: b.id, lon: 310, lat: -9 }], [{ to: a.id, lon: 350, lat: -5 }]], "menggeser satu titik tidak menggeser pasangannya");

  for (const [from, to] of [[a.id, a.id], [a.id, plain.id], [a.id, other.id], [other.id, a.id], [a.id, NaN]]) assert.equal(saveTourLink(db, p1, from, to, { lon: 1, lat: 1 }).ok, false);
  for (const look of [{ lon: NaN, lat: 0 }, { lon: 0, lat: 86 }, { lon: Infinity, lat: 0 }]) assert.equal(saveTourLink(db, p1, a.id, c.id, look).ok, false);
  assert.deepEqual(links(c.id), []);

  const share = createTourShare(db, p1);
  assert.ok(share.ok);
  assert.deepEqual(findSharedTour(db, share.token)?.scenes[0].links, [{ to: b.id, lon: 310, lat: -9 }], "klien mendapat titik yang sama");

  assert.equal(removeTourLink(db, p2, a.id, b.id), false, "lewat proyek lain tidak terhapus");
  assert.equal(removeTourLink(db, p1, b.id, a.id), true);
  assert.deepEqual([links(a.id), links(b.id)], [[], []]);

  assert.ok(saveTourLink(db, p1, a.id, c.id, { lon: 10, lat: 20 }).ok);
  assert.equal(links(c.id)[0].lat, -20, "dari atas, titik kembalinya di bawah");
  assert.equal(await removeFile(db, store, a.id), true);
  assert.deepEqual(links(c.id), []);
});

test("arah di panorama: bolak-balik antara derajat dan vektor, tiba menghadap arah jalan", () => {
  for (const l of [{ lon: 180, lat: 0 }, { lon: 12, lat: -40 }, { lon: 359, lat: 70 }]) {
    const r = lookOf(...dirOf(l));
    assert.ok(Math.abs(turn(r.lon, l.lon)) < 1e-9 && Math.abs(r.lat - l.lat) < 1e-9);
  }
  assert.equal(turn(350, 10), 20);
  assert.equal(turn(10, 350), -20);
  assert.equal(arrival(backOf({ lon: 300, lat: -8 })).lon, 300);
  assert.deepEqual(arrival(undefined), START);
});
