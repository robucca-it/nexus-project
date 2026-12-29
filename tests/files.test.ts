import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "./assertId.ts";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { openDb, createProject, type DB } from "../lib/db.ts";
import { canTouch } from "../lib/access.ts";
import { MAX_FILE_BYTES } from "../lib/config.ts";
import { attachmentsFor, beginUpload, cleanFileName, cleanMime, finishUpload, isPendingAttach, listFiles, previewKind, readyFile, removeFile, reviewFile, sweepStaleUploads } from "../lib/files.ts";
import { contentDisposition, createStore, storeConfigFromEnv, StoreError, type ObjectStore } from "../lib/storage.ts";
import { fmtBytes } from "../lib/util.ts";

const CFG = { endpoint: "https://acct.r2.cloudflarestorage.com", bucket: "narta", accessKeyId: "AKIDEXAMPLE", secretAccessKey: "rahasia-jangan-bocor", region: "auto" };

/** Pengganti object storage di memori: cukup untuk menguji alur catatan berkas. */
function fakeStore() {
  const objects = new Map<string, number>();
  const state = { down: false, signed: [] as { key: string; mime: string; filename: string }[] };
  const store: ObjectStore = {
    async putFile(key: string, path: string, _size: number, o: { mime: string; filename: string }) { return this.put(key, new Uint8Array(readFileSync(path)), o); },
    async presignPut(key, o) {
      state.signed.push({ key, ...o });
      return { url: `https://bucket.test/${key}?sig`, headers: { "content-type": o.mime } };
    },
    async copy() { return false; },
    async presignGet(key) {
      return `https://bucket.test/${key}?get`;
    },
    async head(key) {
      if (state.down) throw new StoreError("down");
      const size = objects.get(key);
      return size === undefined ? null : { size };
    },
    async remove(key) {
      if (state.down) throw new StoreError("down");
      objects.delete(key);
    },
    async put(key, body) {
      objects.set(key, body.length);
    },
    async get() {
      return null;
    },
    async getRange() {
      return null;
    },
  };
  return { store, objects, state };
}

function seed(): { db: DB; nrt: number; wpb: number; user: number } {
  const db = openDb(":memory:");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Klien')").run().lastInsertRowid);
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Rina','r@x.id','x','WPB','staff')").run().lastInsertRowid);
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 }).id;
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  return { db, nrt, wpb, user };
}
const keyOf = (db: DB, id: number) => db.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(id) as string;
const statusOf = (db: DB, id: number) => db.prepare("SELECT status FROM files WHERE id=?").pluck().get(id) as string | undefined;

test("nama dan jenis berkas dibersihkan", () => {
  assert.equal(cleanFileName("  Denah   lantai 1.pdf "), "Denah lantai 1.pdf");
  assert.equal(cleanFileName("C:\\Users\\rina\\render.png"), "render.png");
  assert.equal(cleanFileName("../../etc/passwd"), "passwd");
  assert.equal(cleanFileName("gambar\u202Efdp.exe"), "gambarfdp.exe", "penanda arah teks dibuang");
  assert.equal(cleanFileName("a\u0000b\nc.txt"), "ab c.txt");
  assert.equal(cleanFileName("cafe\u0301.jpg"), "caf\u00e9.jpg", "dinormalkan ke NFC");
  const long = cleanFileName(`${"x".repeat(300)}.skp`)!;
  assert.equal(long.length, 200);
  assert.ok(long.endsWith(".skp"), "ekstensi dipertahankan saat dipotong");
  for (const bad of ["", "   ", "..", "folder/", 42, null, undefined]) assert.equal(cleanFileName(bad), null);

  assert.equal(cleanMime("Image/PNG"), "image/png");
  assert.equal(cleanMime("model/gltf-binary"), "model/gltf-binary");
  for (const bad of ["", "png", "text/html; charset=utf-8", "a/b\r\nx: y", 7, null]) assert.equal(cleanMime(bad), "application/octet-stream");

  assert.equal(fmtBytes(0), "0 B");
  assert.equal(fmtBytes(1536), "1,5 KB");
  assert.equal(fmtBytes(MAX_FILE_BYTES), "500 MB");
});

test("Content-Disposition: ASCII murni, nama asli di filename*", () => {
  const cd = contentDisposition('Denah "final"  \u2713 (rev\'2)*.pdf');
  assert.match(cd, /^[\x20-\x7e]+$/);
  assert.ok(!/ {2}/.test(cd), "tanpa spasi beruntun (aman untuk tanda tangan)");
  assert.equal(cd, `attachment; filename="Denah _final_ _ (rev'2)*.pdf"; filename*=UTF-8''Denah%20%22final%22%20%20%E2%9C%93%20%28rev%272%29%2A.pdf`);
});

test("konfigurasi storage dari env", () => {
  const env = { S3_ENDPOINT: " https://acct.r2.cloudflarestorage.com/ ", S3_BUCKET: "narta", S3_ACCESS_KEY_ID: " id ", S3_SECRET_ACCESS_KEY: "secret\n" };
  assert.deepEqual(storeConfigFromEnv(env), { endpoint: "https://acct.r2.cloudflarestorage.com", bucket: "narta", accessKeyId: "id", secretAccessKey: "secret", region: "auto" });
  assert.equal(storeConfigFromEnv({ ...env, S3_REGION: "sgp1" })?.region, "sgp1");
  assert.equal(storeConfigFromEnv({}), null);
  assert.equal(storeConfigFromEnv({ ...env, S3_SECRET_ACCESS_KEY: " " }), null);
  assert.equal(storeConfigFromEnv({ ...env, S3_ENDPOINT: "acct.r2.cloudflarestorage.com" }), null, "endpoint harus URL http(s)");
  assert.equal(storeConfigFromEnv({ ...env, S3_BUCKET: "a/b" }), null);
  assert.equal(storeConfigFromEnv({ ...env, S3_BUCKET: ".." }), null);
});

test("URL bertanda tangan: unggah terikat jenis, nama, dan sekali tulis; unduh berumur pendek", async () => {
  const store = createStore(CFG);
  const key = "projects/7/0123456789abcdef0123456789abcdef";
  const put = await store.presignPut(key, { mime: "application/pdf", filename: "Denah.pdf" });
  const u = new URL(put.url);
  assert.equal(u.origin + u.pathname, `${CFG.endpoint}/${CFG.bucket}/${key}`);
  assert.equal(u.searchParams.get("X-Amz-SignedHeaders"), "content-disposition;content-type;host;if-none-match");
  assert.equal(u.searchParams.get("X-Amz-Expires"), "3600");
  assert.match(u.searchParams.get("X-Amz-Credential")!, /^AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request$/);
  assert.match(u.searchParams.get("X-Amz-Signature")!, /^[0-9a-f]{64}$/);
  assert.ok(!put.url.includes(CFG.secretAccessKey));
  assert.deepEqual(put.headers, { "content-type": "application/pdf", "content-disposition": contentDisposition("Denah.pdf"), "if-none-match": "*" });

  const other = await store.presignPut(key, { mime: "text/html", filename: "Denah.pdf" });
  assert.notEqual(new URL(other.url).searchParams.get("X-Amz-Signature"), u.searchParams.get("X-Amz-Signature"), "jenis berkas ikut ditandatangani");

  const get = new URL(await store.presignGet(key));
  assert.equal(get.searchParams.get("X-Amz-SignedHeaders"), "host");
  assert.equal(get.searchParams.get("X-Amz-Expires"), "300");

  for (const bad of ["../rahasia", "projects/../../lain", "a b", "a?x=1", "/a", "a//b", ""]) await assert.rejects(store.presignGet(bad), StoreError, bad);
});

test("HEAD dan DELETE ke storage: ukuran, 404, penolakan, dan storage mati", async () => {
  const seen: { method: string; url: string; auth: string }[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method!, url: req.url!, auth: req.headers.authorization ?? "" });
    const name = req.url!.split("/").pop();
    if (name === "ada") res.writeHead(req.method === "DELETE" ? 204 : 200, { "content-length": req.method === "HEAD" ? "11000" : "0" });
    else if (name === "ditolak") res.writeHead(403);
    else if (name === "rusak") res.writeHead(500);
    else res.writeHead(404);
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  try {
    const store = createStore({ ...CFG, endpoint: `http://127.0.0.1:${port}` });
    assert.deepEqual(await store.head("p/ada"), { size: 11000 });
    assert.equal(seen[0].url, "/narta/p/ada");
    assert.match(seen[0].auth, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
    assert.equal(await store.head("p/hilang"), null);
    await assert.rejects(store.head("p/ditolak"), StoreError);
    await store.remove("p/ada");
    await store.remove("p/hilang"); // sudah tidak ada: tetap berhasil
    const before = seen.length;
    await assert.rejects(store.remove("p/rusak"), StoreError);
    assert.equal(seen.length - before, 3, "galat 5xx dicoba ulang dua kali");
  } finally {
    await new Promise((r) => server.close(r));
  }
  const dead = createStore({ ...CFG, endpoint: `http://127.0.0.1:${port}` });
  await assert.rejects(dead.head("p/ada"), StoreError, "storage tidak bisa dihubungi");
});

test("unggah: validasi, baris pending, kunci acak tanpa nama asli", async () => {
  const { db, wpb, user } = seed();
  const { store, state } = fakeStore();
  const base = { projectId: wpb, userId: user, mime: "application/pdf" };
  assert.equal((await beginUpload(db, store, { ...base, name: "a.pdf", size: 0 })).ok, false);
  assert.equal((await beginUpload(db, store, { ...base, name: "a.pdf", size: 1.5 })).ok, false);
  assert.equal((await beginUpload(db, store, { ...base, name: "a.pdf", size: "10" })).ok, false);
  assert.equal((await beginUpload(db, store, { ...base, name: "a.pdf", size: MAX_FILE_BYTES + 1 })).ok, false);
  assert.equal((await beginUpload(db, store, { ...base, name: "/", size: 10 })).ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) FROM files").pluck().get(), 0, "input tidak valid tidak meninggalkan baris");

  const r = await beginUpload(db, store, { ...base, name: " PT Klien Rahasia - Denah.pdf", mime: "bukan mime", size: MAX_FILE_BYTES });
  assert.ok(r.ok);
  const row = db.prepare("SELECT * FROM files WHERE id=?").get(r.id) as Record<string, unknown>;
  assert.equal(row.status, "pending");
  assert.equal(row.name, "PT Klien Rahasia - Denah.pdf");
  assert.equal(row.mime, "application/octet-stream");
  assert.equal(row.uploaded_by, user);
  assert.match(row.object_key as string, new RegExp(`^projects/${wpb}/[0-9a-f]{32}$`));
  assert.deepEqual(state.signed, [{ key: row.object_key, mime: "application/octet-stream", filename: "PT Klien Rahasia - Denah.pdf" }]);
  assert.equal(listFiles(db, wpb).count, 0, "berkas pending belum tampil");
  assert.equal(readyFile(db, r.id), undefined, "berkas pending belum bisa diunduh");
});

test("konfirmasi unggahan: objek harus ada dan ukurannya cocok", async () => {
  const { db, wpb, user } = seed();
  const { store, objects, state } = fakeStore();
  const up = async (name: string, size: number) => {
    const r = await beginUpload(db, store, { projectId: wpb, userId: user, name, mime: "image/png", size });
    assert.ok(r.ok);
    return r.id;
  };

  const a = await up("a.png", 100);
  assert.deepEqual(await finishUpload(db, store, a), { ok: false, error: "File belum tersimpan di penyimpanan. Unggah kembali." });
  assert.equal(statusOf(db, a), "pending");

  state.down = true;
  await assert.rejects(finishUpload(db, store, a), StoreError);
  assert.equal(statusOf(db, a), "pending", "storage mati: status tidak berubah");
  state.down = false;

  objects.set(keyOf(db, a), 100);
  assert.deepEqual(await finishUpload(db, store, a), { ok: true });
  assert.equal(statusOf(db, a), "ready");
  assert.deepEqual(await finishUpload(db, store, a), { ok: true }, "aman dipanggil ulang");

  // Isi yang diunggah bukan berkas yang didaftarkan: objeknya dibuang. Barisnya tetap 'pending'
  // (URL unggahnya masih berlaku, objek masih bisa muncul lagi) sampai disapu.
  const b = await up("b.png", 100);
  const bKey = keyOf(db, b);
  objects.set(bKey, 5_000_000);
  assert.equal((await finishUpload(db, store, b)).ok, false);
  assert.equal(statusOf(db, b), "pending");
  assert.ok(!objects.has(bKey));

  assert.equal((await finishUpload(db, store, 9999)).ok, false);

  const c = await up("c.png", 50);
  objects.set(keyOf(db, c), 50);
  await finishUpload(db, store, c);
  const list = listFiles(db, wpb);
  assert.deepEqual(list.rows.map((f) => [f.name, f.size_bytes, f.uploader]), [["c.png", 50, "Rina"], ["a.png", 100, "Rina"]]);
  assert.equal(list.count, 2);
  assert.equal(list.bytes, 150);
  // Tanggal unggah mengikuti WIB: unggahan pukul 20.00 UTC sudah masuk hari berikutnya di Jakarta.
  db.prepare("UPDATE files SET created_at='2026-12-14 20:00:00' WHERE id=?").run(a);
  assert.equal(listFiles(db, wpb).rows.find((f) => f.id === a)?.uploaded_on, "2026-12-15");
  assert.equal(listFiles(db, wpb, 1).rows.length, 1);
  assert.deepEqual(readyFile(db, a), { object_key: keyOf(db, a), agency: "WPB", mime: "image/png", name: "a.png", size_bytes: 100 });
});

test("hapus berkas: objek dulu, baris tetap ada bila storage gagal", async () => {
  const { db, wpb, user } = seed();
  const { store, objects, state } = fakeStore();
  const r = await beginUpload(db, store, { projectId: wpb, userId: user, name: "a.glb", mime: "model/gltf-binary", size: 10 });
  assert.ok(r.ok);
  const key = keyOf(db, r.id);
  objects.set(key, 10);
  await finishUpload(db, store, r.id);

  state.down = true;
  await assert.rejects(removeFile(db, store, r.id), StoreError);
  assert.equal(statusOf(db, r.id), "ready", "baris tidak hilang sebelum objeknya terhapus");
  state.down = false;
  // Proyek yang masih punya berkas tidak bisa dihapus: objek di bucket harus dibersihkan dulu.
  assert.throws(() => db.prepare("DELETE FROM projects WHERE id=?").run(wpb), /FOREIGN KEY/);

  assert.equal(await removeFile(db, store, r.id), true);
  assert.equal(statusOf(db, r.id), undefined);
  assert.ok(!objects.has(key));
  assert.equal(await removeFile(db, store, r.id), false);
});

test("lampiran kotak tulis hanya bisa dilepas pengunggahnya, selama belum dipakai", async () => {
  const { db, nrt, wpb, user } = seed();
  const { store } = fakeStore();
  const r = await beginUpload(db, store, { projectId: nrt, userId: user, name: "a.png", mime: "image/png", size: 10 });
  assert.ok(r.ok);
  assert.equal(isPendingAttach(db, r.id, nrt, user), true, "berlaku untuk kedua divisi");
  assert.equal(isPendingAttach(db, r.id, wpb, user), false, "proyek lain");
  assert.equal(isPendingAttach(db, r.id, nrt, user + 1), false, "orang lain");
  db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, source_file_id, est_usd) VALUES (?,?,'image','sdr5-edit','x',?,0)").run(nrt, user, r.id);
  assert.equal(isPendingAttach(db, r.id, nrt, user), false, "sudah jadi acuan satu permintaan");
});

test("unggahan yang tidak selesai dibersihkan setelah sehari", async () => {
  const { db, wpb, user } = seed();
  const { store, objects, state } = fakeStore();
  const ids: number[] = [];
  for (const name of ["lama-1", "lama-2", "baru", "siap"]) {
    const r = await beginUpload(db, store, { projectId: wpb, userId: user, name, mime: "", size: 10 });
    assert.ok(r.ok);
    ids.push(r.id);
    objects.set(keyOf(db, r.id), 10);
  }
  const [lama1, lama2, baru, siap] = ids;
  await finishUpload(db, store, siap);
  objects.delete(keyOf(db, lama2)); // unggahan yang gagal sebelum ada objeknya
  db.prepare("UPDATE files SET created_at=datetime('now','-2 days') WHERE id IN (?,?,?)").run(lama1, lama2, siap);

  state.down = true;
  assert.equal(await sweepStaleUploads(db, store), 0, "storage mati: tidak ada yang dihapus, tidak melempar");
  assert.equal(statusOf(db, lama1), "pending");
  state.down = false;

  assert.equal(await sweepStaleUploads(db, store, 1), 1, "dibatasi per sapuan");
  assert.equal(await sweepStaleUploads(db, store), 1);
  assert.equal(await sweepStaleUploads(db, store), 0);
  assert.deepEqual([statusOf(db, lama1), statusOf(db, lama2), statusOf(db, baru), statusOf(db, siap)], [undefined, undefined, "pending", "ready"]);
  assert.deepEqual([...objects.keys()].sort(), [keyOf(db, baru), keyOf(db, siap)].sort(), "objek milik unggahan basi ikut dihapus");
});

test("akses berkas mengikuti divisi proyeknya", async () => {
  const { db, nrt, wpb, user } = seed();
  const { store } = fakeStore();
  const a = await beginUpload(db, store, { projectId: nrt, userId: user, name: "a", mime: "", size: 1 });
  const b = await beginUpload(db, store, { projectId: wpb, userId: user, name: "b", mime: "", size: 1 });
  assert.ok(a.ok && b.ok);
  assert.ok(canTouch(db, { agency: "NRT" }, "file", a.id));
  assert.ok(!canTouch(db, { agency: "NRT" }, "file", b.id));
  assert.ok(canTouch(db, { agency: "WPB" }, "file", b.id));
  assert.ok(canTouch(db, { agency: "ALL" }, "file", a.id));
  assert.ok(!canTouch(db, { agency: "ALL" }, "file", 9999));
});

test("lampiran konten: terikat pada konten proyek yang sama, terbuka untuk klien hanya saat kontennya tampil", async () => {
  const { db, nrt, wpb, user } = seed();
  const { store, objects } = fakeStore();
  const content = (pid: number, date: string, status: string) =>
    Number(db.prepare("INSERT INTO content_items (project_id, publish_date, platform, idea, status) VALUES (?, ?, 'Instagram Feed', 'x', ?)").run(pid, date, status).lastInsertRowid);
  const upload = async (projectId: number, contentId: number | null, name: string, mime = "image/jpeg") => {
    const r = await beginUpload(db, store, { projectId, userId: user, name, mime, size: 10, contentId });
    assert.ok(r.ok, name);
    objects.set(keyOf(db, r.id), 10);
    assert.deepEqual(await finishUpload(db, store, r.id), { ok: true });
    return r.id;
  };
  const draft = content(nrt, "2026-12-03", "draf");
  const sent = content(nrt, "2026-12-05", "review_klien");
  const january = content(nrt, "2027-01-02", "review_klien");

  // Konten proyek lain atau yang tidak ada ditolak sebelum ada baris maupun URL unggah.
  const otherProject = await beginUpload(db, store, { projectId: wpb, userId: user, name: "a.jpg", mime: "image/jpeg", size: 10, contentId: sent });
  assert.deepEqual(otherProject, { ok: false, error: "Konten tidak ditemukan." });
  assert.equal((await beginUpload(db, store, { projectId: nrt, userId: user, name: "a.jpg", mime: "image/jpeg", size: 10, contentId: 999 })).ok, false);
  assert.equal(db.prepare("SELECT COUNT(*) FROM files").pluck().get(), 0);

  const fDraft = await upload(nrt, draft, "draf.jpg");
  const fSent = await upload(nrt, sent, "feed.jpg");
  const fSentVideo = await upload(nrt, sent, "reel.mp4", "video/mp4");
  const fJan = await upload(nrt, january, "januari.jpg");
  const fPlain = await upload(nrt, null, "kontrak.pdf", "application/pdf");
  const pending = await beginUpload(db, store, { projectId: nrt, userId: user, name: "belum.jpg", mime: "image/jpeg", size: 10, contentId: sent });
  assert.ok(pending.ok);

  // Halaman tim: semua lampiran siap pakai per konten, urut unggah; yang pending tidak ikut.
  const att = attachmentsFor(db, nrt, [draft, sent, january]);
  assert.deepEqual(att.get(sent)?.map((f) => f.name), ["feed.jpg", "reel.mp4"]);
  assert.deepEqual(att.get(draft)?.map((f) => f.name), ["draf.jpg"]);
  assert.equal(attachmentsFor(db, wpb, [sent]).size, 0, "proyek lain tidak mendapat lampiran ini");
  assert.equal(attachmentsFor(db, nrt, []).size, 0);
  assert.equal(listFiles(db, nrt).rows.find((f) => f.id === fSent)?.content_id, sent, "lampiran tetap tampil sebagai berkas proyek");

  // Link pratinjau Desember: hanya lampiran konten yang sudah dikirim ke klien di bulan itu.
  const link = { project_id: nrt, month: "2026-12" };
  assert.equal(reviewFile(db, link, fSent)?.mime, "image/jpeg");
  assert.equal(reviewFile(db, link, fSentVideo)?.mime, "video/mp4");
  assert.equal(reviewFile(db, link, fDraft), undefined, "konten masih draf");
  assert.equal(reviewFile(db, link, fJan), undefined, "bulan lain");
  assert.equal(reviewFile(db, link, fPlain), undefined, "berkas proyek biasa tidak pernah terbuka lewat link klien");
  assert.equal(reviewFile(db, link, pending.id), undefined, "unggahan belum selesai");
  assert.equal(reviewFile(db, { project_id: wpb, month: "2026-12" }, fSent), undefined, "link proyek lain");
  db.prepare("UPDATE content_items SET status='draf' WHERE id=?").run(sent);
  assert.equal(reviewFile(db, link, fSent), undefined, "konten ditarik kembali ke draf: lampiran tertutup lagi");

  // Konten dihapus: berkasnya tetap ada sebagai berkas proyek biasa (objeknya tidak menjadi yatim).
  db.prepare("DELETE FROM content_items WHERE id=?").run(sent);
  assert.equal(db.prepare("SELECT content_id FROM files WHERE id=?").pluck().get(fSent), null);
  assert.equal(statusOf(db, fSent), "ready");
  assert.equal(objects.has(keyOf(db, fSent)), true);

  assert.deepEqual(["image/png", "image/gif", "video/mp4", "video/quicktime", "application/pdf", "image/svg+xml"].map(previewKind), ["image", "image", "video", "file", "file", "file"]);
});
