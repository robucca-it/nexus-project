import { test } from "node:test";
import assert from "./assertId.ts";
import sharp from "sharp";
import { openDb, createProject } from "../lib/db.ts";
import { applyMarked, frameFor, prepareMarked } from "../lib/markImage.ts";
import { isLoop, MARK_SCALE, MAX_POINTS, MAX_STROKES, parseMark, type Mark } from "../lib/markShape.ts";
import { historyText, mediaHistory } from "../lib/mediaContext.ts";
import { createJob, editModelFor, markedPrompt, syncJob } from "../lib/media.ts";
import type { MediaProvider } from "../lib/mediaProvider.ts";
import type { ObjectStore } from "../lib/storage.ts";

const RATIOS = ["1:1", "16:9", "4:3", "3:4", "9:16"];

/** Gambar bergradasi: setiap piksel berbeda, jadi pergeseran satu piksel pun ketahuan. */
function photo(width: number, height: number) {
  const b = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) b.set([(x * 7) % 256, (y * 5) % 256, (x + y) % 256], (y * width + x) * 3);
  return sharp(b, { raw: { width, height, channels: 3 } });
}
const flat = (width: number, height: number, background: string) => sharp({ create: { width, height, channels: 3, background } }).png().toBuffer();
const raw = (b: Uint8Array) => sharp(b).removeAlpha().raw().toBuffer({ resolveWithObject: true });
// Titik di tengah, garis tengah 20% sisi terpendek.
const DOT: Mark = [{ w: 2000, p: [5000, 5000] }];

test("tanda: hanya angka dalam batas yang diterima", () => {
  const ok = [{ w: 700, p: [0, 0, 10000, 10000] }, { w: 700, fill: true, p: [1, 2, 3, 4, 5, 6] }];
  assert.deepEqual(parseMark(JSON.stringify(ok)), ok);
  assert.deepEqual(parseMark(JSON.stringify([{ w: 700, p: [1, 2], fill: "x", d: "<script>" }])), [{ w: 700, p: [1, 2] }], "isian lain dibuang");
  for (const bad of [null, 5, "", "{", "[]", "{}", "[null]", '[{"w":700}]', '[{"w":700,"p":[1]}]', '[{"w":700,"p":[1,2,3]}]', '[{"w":700,"p":[1,-1]}]', '[{"w":700,"p":[1,10001]}]', '[{"w":700,"p":[1,"2"]}]', '[{"w":700,"p":[1.5,2]}]', '[{"w":0,"p":[1,2]}]', '[{"w":99999,"p":[1,2]}]']) assert.equal(parseMark(bad), null, String(bad));
  assert.equal(parseMark(JSON.stringify(Array.from({ length: MAX_STROKES + 1 }, () => ({ w: 700, p: [1, 2] })))), null, "terlalu banyak goresan");
  assert.equal(parseMark(JSON.stringify([{ w: 700, p: Array((MAX_POINTS + 1) * 2).fill(1) }])), null, "terlalu banyak titik");
});

test("tanda: goresan melingkar dikenali, garis dan sapuan tidak", () => {
  const circle = Array.from({ length: 24 }, (_, i) => [500 + 200 * Math.cos((i / 24) * 2 * Math.PI), 500 + 200 * Math.sin((i / 24) * 2 * Math.PI)]).flat();
  assert.equal(isLoop(circle, 40), true);
  assert.equal(isLoop(circle.slice(0, 24), 40), false, "setengah lingkaran");
  assert.equal(isLoop(Array.from({ length: 20 }, (_, i) => [i * 20, 500]).flat(), 40), false, "garis lurus");
  assert.equal(isLoop([10, 10], 40), false, "satu titik");
  assert.equal(isLoop(circle.map((v) => 500 + (v - 500) / 20), 40), false, "coretan sekecil kuasnya");
});

test("bingkai: rasio terdekat, menambah tepi dan tidak pernah memotong", () => {
  assert.deepEqual(frameFor(1600, 900, RATIOS), { ratio: "16:9", width: 1600, height: 900, left: 0, top: 0 });
  assert.deepEqual(frameFor(1000, 1100, RATIOS), { ratio: "1:1", width: 1100, height: 1100, left: 50, top: 0 });
  for (const [w, h] of [[3000, 400], [401, 1999], [1234, 777]]) {
    const f = frameFor(w, h, RATIOS);
    assert.ok(f.width >= w && f.height >= h);
  }
});

test("ubah bagian: di luar tanda piksel tidak berubah sama sekali, di dalamnya berubah", async () => {
  // 500x300 tidak pas dengan rasio mana pun, jadi bingkainya bertepi; hasil model berukuran lain.
  const original = await photo(500, 300).png().toBuffer();
  const f = frameFor(500, 300, RATIOS);
  assert.equal(f.ratio, "16:9");
  // L cekung + lingkaran + titik: sudut dalam L tidak boleh bocor keluar.
  const marks: Mark[] = [DOT, [{ w: 600, p: [2000, 2000, 2000, 8000, 7000, 8000] }], [{ w: 300, fill: true, p: [3000, 3000, 7000, 3000, 7000, 7000, 3000, 7000] }], [{ w: 100, p: [5000, 5000] }]];
  for (const mark of marks) {
    const out = await applyMarked(original, await flat(1376, 768, "#ff0000"), mark, RATIOS);
    const [a, b] = [await raw(original), await raw(out)];
    assert.deepEqual([b.info.width, b.info.height], [500, 300], "ukuran asli dipertahankan");
    const { markSvg } = await import("../lib/markShape.ts");
    const mask = await sharp(Buffer.from(markSvg(mark, 500, 300, "#fff", "#000"))).removeAlpha().extractChannel(0).raw().toBuffer();
    let outside = 0, full = 0;
    for (let i = 0; i < mask.length; i++) {
      const same = a.data[i * 3] === b.data[i * 3] && a.data[i * 3 + 1] === b.data[i * 3 + 1] && a.data[i * 3 + 2] === b.data[i * 3 + 2];
      if (mask[i] === 0 && !same) outside++;
      if (b.data[i * 3] > 250 && b.data[i * 3 + 1] < 5 && b.data[i * 3 + 2] < 5) full++;
    }
    assert.equal(outside, 0, "piksel di luar tanda berubah");
    assert.ok(full > 0, "bagian yang ditandai berubah");
  }
});

test("ubah bagian: hasil model ditempel pada posisi yang sama dengan gambar asli", async () => {
  // Model mengembalikan gambar berbingkai yang dikirim, tanpa perubahan: hasil tempelnya harus mirip aslinya.
  const original = await sharp({ create: { width: 500, height: 300, channels: 3, background: "#fff" } })
    .composite([{ input: await flat(60, 60, "#003366"), left: 220, top: 120 }]).png().toBuffer();
  const { base } = await prepareMarked(original, DOT, RATIOS);
  const f = frameFor(500, 300, RATIOS);
  const sent = await raw(base);
  assert.deepEqual([sent.info.width, sent.info.height], [f.width, f.height]);
  const [a, b] = [await raw(original), await raw(await applyMarked(original, await sharp(base).resize(1376, 768).png().toBuffer(), DOT, RATIOS))];
  let sum = 0;
  for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
  assert.ok(sum / a.data.length < 1, `selisih rata-rata ${sum / a.data.length}`);
});

/** Kanvas berbintik seperti kertas, dengan kotak-kotak berwarna di atasnya. `shift` = geseran warna model. */
async function canvas(boxes: [x: number, y: number, w: number, h: number, color: string][], { shift = 0, seed = 1, background = "#9fc1cc" } = {}) {
  const drawn = await raw(await sharp({ create: { width: 600, height: 600, channels: 3, background } })
    .composite(await Promise.all(boxes.map(async ([left, top, w, h, color]) => ({ input: await flat(w, h, color), left, top })))).png().toBuffer());
  let s = seed;
  const d = drawn.data.map((v, i) => { if (i % 3 === 0) s = (s * 1103515245 + 12345) & 0x7fffffff; return Math.max(0, Math.min(255, v + shift + (s % 9) - 4)); });
  return sharp(Buffer.from(d), { raw: { width: 600, height: 600, channels: 3 } }).png().toBuffer();
}
/** Selisih rata-rata bertanda di satu kotak: menangkap tambalan, mengabaikan bintik. */
function shiftIn(a: Buffer, b: Buffer, x: number, y: number, w: number, h: number) {
  let sum = 0;
  for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) for (let c = 0; c < 3; c++) sum += b[(j * 600 + i) * 3 + c] - a[(j * 600 + i) * 3 + c];
  return sum / (w * h * 3);
}
const at600 = (d: Buffer, x: number, y: number) => [...d.subarray((y * 600 + x) * 3, (y * 600 + x) * 3 + 3)];
const close = (got: number[], want: number[], by: number, msg: string) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= by), `${msg}: ${got} bukan ${want}`);
// Sapuan mendatar x 180-420, y 240-360.
const SWEEP: Mark = [{ w: 2000, p: [4000, 5000, 6000, 5000] }];

test("ubah bagian: geseran warna model tidak meninggalkan tambalan di latar", async () => {
  const before = await canvas([]);
  const after = await canvas([[270, 270, 60, 60, "#8a1010"]], { shift: -12, seed: 5 });
  const [a, b] = [await raw(before), await raw(await applyMarked(before, after, SWEEP, RATIOS))];
  for (const [x, y] of [[200, 280], [380, 280], [290, 245], [290, 345]]) assert.ok(Math.abs(shiftIn(a.data, b.data, x, y, 20, 12)) < 1.5, `latar di ${x},${y} bergeser ${shiftIn(a.data, b.data, x, y, 20, 12)}`);
  close(at600(b.data, 300, 300), [0x8a, 0x10, 0x10], 8, "objek baru ada, warnanya ikut dikoreksi");
});

test("ubah bagian: objek yang sedikit keluar dari tanda tetap utuh, objek lain tidak tersentuh", async () => {
  const tree: [number, number, number, number, string] = [450, 200, 60, 200, "#1e4020"];
  const before = await canvas([tree]);
  // Objek baru 35 px melewati tepi bawah tanda; model juga mengubah warna pohon di dekatnya.
  const after = await canvas([[270, 290, 60, 105, "#8a1010"], [450, 200, 60, 200, "#c0a020"]], { shift: -10, seed: 5 });
  const [a, b] = [await raw(before), await raw(await applyMarked(before, after, SWEEP, RATIOS))];
  close(at600(b.data, 300, 385), [0x8a, 0x10, 0x10], 10, "bagian yang keluar dari tanda");
  for (let y = 200; y < 400; y += 3) for (let x = 450; x < 510; x += 3) assert.deepEqual(at600(b.data, x, y), at600(a.data, x, y));
  for (const [x, y] of [[20, 20], [300, 200], [300, 470], [150, 300]]) assert.deepEqual(at600(b.data, x, y), at600(a.data, x, y));
});

test("ubah bagian: model yang mengecat ulang sekitarnya tetap dibatasi tanda", async () => {
  const before = await canvas([]);
  const after = await canvas([], { background: "#b04030", seed: 5 });
  // Dinding di sekitar tanda ikut dicat, sisanya sama.
  const wall = await sharp(before).composite([{ input: await sharp(after).extract({ left: 60, top: 60, width: 480, height: 480 }).png().toBuffer(), left: 60, top: 60 }]).png().toBuffer();
  for (const result of [after, wall]) {
    const [a, b] = [await raw(before), await raw(await applyMarked(before, result, SWEEP, RATIOS))];
    close(at600(b.data, 300, 300), [0xb0, 0x40, 0x30], 8, "di dalam tanda");
    for (const [x, y] of [[300, 236], [300, 364], [174, 300], [426, 300], [300, 380]]) assert.deepEqual(at600(b.data, x, y), at600(a.data, x, y));
  }
});

test("ubah bagian: perubahan nada warna yang halus tetap diterapkan", async () => {
  const before = await canvas([]);
  // Seluruh gambar bergeser -8; di area tanda model menggelapkan 20 lagi sesuai permintaan.
  const drifted = await canvas([], { shift: -8, seed: 5 });
  const darker = await canvas([], { shift: -28, seed: 6 });
  const result = await sharp(drifted).composite([{ input: await sharp(darker).extract({ left: 170, top: 230, width: 260, height: 140 }).png().toBuffer(), left: 170, top: 230 }]).png().toBuffer();
  const [a, b] = [await raw(before), await raw(await applyMarked(before, result, SWEEP, RATIOS))];
  const got = shiftIn(a.data, b.data, 270, 285, 60, 30);
  assert.ok(got < -14 && got > -26, `digelapkan ${got}`);
});

test("ubah bagian: gambar abu-abu dan transparan", async () => {
  const gray = await sharp(await canvas([])).greyscale().png().toBuffer();
  const after = await canvas([[270, 270, 60, 60, "#8a1010"]], { seed: 5, background: "#bbbbbb" });
  close(at600((await raw(await applyMarked(gray, after, SWEEP, RATIOS))).data, 300, 300), [0x8a, 0x10, 0x10], 10, "objek di gambar abu-abu");
  const clear = await sharp({ create: { width: 600, height: 600, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const out = await sharp(await applyMarked(clear, await canvas([[270, 270, 60, 60, "#8a1010"]], { background: "#ffffff" }), SWEEP, RATIOS)).raw().toBuffer({ resolveWithObject: true });
  assert.equal(out.info.channels, 4);
  assert.equal(out.data[(300 * 600 + 300) * 4 + 3], 255, "objek baru tidak tembus pandang");
  assert.equal(out.data[(50 * 600 + 50) * 4 + 3], 0, "di luar tanda tetap transparan");
});

test("ubah bagian: format asli diikuti, foto berorientasi EXIF tegak, hasil yang tidak sejajar ditolak", async () => {
  const jpg = await photo(400, 300).jpeg().withMetadata({ orientation: 6 }).toBuffer();
  const out = await applyMarked(jpg, await flat(768, 1024, "#ff0000"), DOT, RATIOS);
  const meta = await sharp(out).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height, meta.orientation ?? 1], ["jpeg", 300, 400, 1]);
  const webp = await photo(300, 300).webp().toBuffer();
  assert.equal((await sharp(await applyMarked(webp, await flat(1024, 1024, "#ff0000"), DOT, RATIOS)).metadata()).format, "png");
  await assert.rejects(applyMarked(webp, await flat(1376, 768, "#ff0000"), DOT, RATIOS), /tidak sejajar/);
  await assert.rejects(prepareMarked(new Uint8Array([1, 2, 3]), DOT, RATIOS), /tidak dapat dibaca/);
});

test("gambar penanda: area tanda dicat, sisanya sama dengan gambar yang dikirim", async () => {
  const { base, marked, ratio } = await prepareMarked(await flat(400, 400, "#ffffff"), DOT, RATIOS);
  assert.equal(ratio, "1:1");
  const [a, b] = [await raw(base), await raw(marked)];
  const at = (d: Buffer, x: number, y: number) => [...d.subarray((y * 400 + x) * 3, (y * 400 + x) * 3 + 3)];
  assert.deepEqual(at(a.data, 200, 200), [255, 255, 255]);
  const [r, g, bl] = at(b.data, 200, 200);
  assert.ok(r > 245 && g > 90 && g < 140 && bl > 245, `cat tembus pandang: ${[r, g, bl]}`);
  assert.deepEqual(at(b.data, 20, 20), [255, 255, 255]);
});

function seed(price = 0.05) {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'wira@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const project = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 }).id;
  const objects = new Map<string, Uint8Array>();
  const store = { get: async (k: string) => objects.get(k) ?? null, put: async (k: string, b: Uint8Array) => { objects.set(k, b); }, presignGet: async (k: string) => `https://bucket.test/${k}` } as unknown as ObjectStore;
  const inputs: Record<string, unknown>[] = [];
  const s = { body: new Uint8Array() as Uint8Array };
  const provider = {
    has: () => true,
    async estimate() { return price; },
    async submit(_e: string, input: Record<string, unknown>) { inputs.push(input); return { requestId: "r1", statusUrl: "q", responseUrl: "q", cancelUrl: "q" }; },
    async status() { return { state: "done" }; },
    async result(u: string) { return u; },
    async download() { return { bytes: s.body, mime: "image/png" }; },
  } as unknown as MediaProvider;
  const add = (bytes: Uint8Array, mime = "image/png") => {
    objects.set("asli", bytes);
    return Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status) VALUES (?, 'asli.png', 'asli', ?, ?, ?, 'ready')").run(project, mime, bytes.length, user).lastInsertRowid);
  };
  return { db, user, project, store, objects, provider, inputs, s, add };
}

test("job bertanda: model menerima dua gambar, hasilnya hanya berubah di area tanda", async () => {
  for (const model of ["sdr5-edit", "nb3-edit"]) {
    const x = seed();
    const original = await photo(320, 320).png().toBuffer();
    const file = x.add(original);
    const r = await createJob(x.db, x.store, x.provider, { projectId: x.project, userId: x.user, model, prompt: "pintu jadi merah", request: "pintu jadi merah", sourceFileId: file, mark: DOT, board: true });
    assert.ok(r.ok);
    const input = x.inputs[0];
    const urls = model === "sdr5-edit" ? (input.image_urls as string[]) : [input.sourceUrl as string, input.markedUrl as string];
    assert.equal(urls.length, 2);
    assert.ok(urls.every((u) => u.startsWith(`https://bucket.test/projects/${x.project}/`)), "yang dikirim salinan sementara, bukan berkas asli");
    assert.equal(input.prompt, markedPrompt("pintu jadi merah"));
    assert.equal(input.aspect_ratio ?? input.aspectRatio, "1:1");
    assert.equal(x.db.prepare("SELECT COUNT(*) FROM files WHERE status='ready'").pluck().get(), 1, "salinan sementara tidak tampil di Berkas");
    assert.equal(x.db.prepare("SELECT prompt FROM media_jobs").pluck().get(), "pintu jadi merah", "yang dicatat teks pengguna");
    assert.match(historyText(mediaHistory(x.db, x.project, x.user)), /hanya bagian yang ditandai pengguna/);

    x.s.body = await flat(1024, 1024, "#ff0000");
    x.db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
    await syncJob(x.db, x.store, x.provider, r.id);
    const j = x.db.prepare("SELECT j.status, j.error, f.object_key AS key, f.size_bytes AS size FROM media_jobs j LEFT JOIN files f ON f.id=j.file_id WHERE j.id=?").get(r.id) as { status: string; error: string | null; key: string; size: number };
    assert.deepEqual([j.status, j.error], ["done", null]);
    const saved = x.objects.get(j.key)!;
    assert.equal(saved.length, j.size, "ukuran yang dicatat ukuran hasil tempel");
    const [a, b] = [await raw(original), await raw(saved)];
    const px = (d: Buffer, p: number, q: number) => [...d.subarray((q * 320 + p) * 3, (q * 320 + p) * 3 + 3)];
    assert.deepEqual(px(b.data, 160, 160), [255, 0, 0]);
    assert.deepEqual(px(b.data, 10, 10), px(a.data, 10, 10));
  }
});

test("job bertanda: gambar asal terhapus atau jenis yang salah tidak menyimpan hasil mentah", async () => {
  const x = seed();
  const file = x.add(await photo(300, 300).png().toBuffer());
  const base = { projectId: x.project, userId: x.user, prompt: "pintu jadi merah", sourceFileId: file, mark: DOT };
  assert.match(((await createJob(x.db, x.store, x.provider, { ...base, model: "sdr5", ratio: "1:1" })) as { error: string }).error, /tidak dapat mengubah bagian/);
  assert.match(((await createJob(x.db, x.store, x.provider, { ...base, model: "hsd25-i2v", duration: 5 })) as { error: string }).error, /tidak dapat mengubah bagian/);
  const r = await createJob(x.db, x.store, x.provider, { ...base, model: "sdr5-edit" });
  assert.ok(r.ok);
  x.objects.delete("asli");
  x.s.body = await flat(1024, 1024, "#ff0000");
  x.db.prepare("UPDATE media_jobs SET polled_at=datetime('now','-1 minutes')").run();
  await syncJob(x.db, x.store, x.provider, r.id);
  const j = x.db.prepare("SELECT status, error, file_id FROM media_jobs WHERE id=?").get(r.id) as { status: string; error: string; file_id: number | null };
  assert.equal(j.status, "failed");
  assert.match(j.error, /Gambar asal sudah dihapus/);
  assert.equal(j.file_id, null);
  assert.match(((await createJob(x.db, x.store, x.provider, { ...base, model: "sdr5-edit" })) as { error: string }).error, /tidak ditemukan di penyimpanan/);
});

test("model ubah gambar mengikuti pembuat gambarnya, dengan cadangan bawaan", () => {
  const x = seed();
  const file = x.add(new Uint8Array(20));
  const made = (model: string) => { x.db.prepare("DELETE FROM media_jobs").run(); x.db.prepare("INSERT INTO media_jobs (project_id, user_id, kind, model, prompt, est_usd, file_id) VALUES (?,?,'image',?,'x',0,?)").run(x.project, x.user, model, file); };
  assert.equal(editModelFor(x.db, x.provider, x.project, file), "nb3-edit", "unggahan memakai bawaan");
  made("sdr5");
  assert.equal(editModelFor(x.db, x.provider, x.project, file), "sdr5-edit");
  assert.equal(editModelFor(x.db, { has: (e: string) => e.startsWith("gemini") } as never, x.project, file), "nb3-edit", "penyedianya tidak aktif lagi");
  made("nb3-edit");
  assert.equal(editModelFor(x.db, x.provider, x.project, file), "nb3-edit");
  assert.equal(MARK_SCALE, 10_000);
});
