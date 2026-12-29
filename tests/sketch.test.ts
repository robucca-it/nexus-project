import { test } from "node:test";
import assert from "./assertId.ts";
import sharp from "sharp";
import { openDb, createProject } from "../lib/db.ts";
import { startTurn, undoTurn, type Scope } from "../lib/assistant.ts";
import { runTool } from "../lib/assistantTools.ts";
import { MAX_SKETCH_PER_TURN, chatSketches, checkSketch, createSketch, getSketch, readSketch, sourceLines } from "../lib/sketch.ts";
import { layoutView, legendOf, slopeOf, slopeText, type Layout, type SketchSpec, type SketchView } from "../lib/sketchLayout.ts";
import { sketchName, sketchPng, sketchSvg } from "../lib/sketchPng.ts";
import { turnPhotos } from "../lib/waAnswer.ts";

const TODAY = "2026-12-29";
const src = { asal: "data", sumber: "Hal 25" };
/** Ramp U: jalur 1 naik ke kiri di belakang, bordes, lalu jalur 2 naik ke kanan. */
const samping = {
  nama: "Tampak samping", satuan: "m", elemen: [
    { jenis: "garis", titik: [[-1, 0], [18.5, 0]], warna: "redup" },
    { jenis: "bidang", titik: [[0, 1.6], [2.21, 1.6], [2.21, 1.48], [0, 1.48]], label: "Bordes" },
    { jenis: "garis", titik: [[17.11, 0], [2.21, 1.6]], gaya: "putus", panah: true },
    { jenis: "garis", titik: [[2.21, 1.6], [17.33, 3.38]], panah: true },
    { jenis: "ukuran", dari: [2.21, 1.6], ke: [17.33, 3.38], arah: "datar", sisi: "atas", nilai: 15.12, ...src },
    { jenis: "ukuran", dari: [0, 0], ke: [2.21, 0], sisi: "bawah", nilai: 2.21, ...src },
    { jenis: "ukuran", dari: [2.21, 0], ke: [17.11, 0], sisi: "bawah", nilai: 14.9, ...src },
    { jenis: "ukuran", dari: [0, 0], ke: [17.11, 0], sisi: "bawah", nilai: 17.11, asal: "hitungan", sumber: "2,21 + 14,90" },
    { jenis: "ukuran", dari: [17.33, 0], ke: [17.33, 3.38], sisi: "kanan", nilai: 3.38, ...src },
    { jenis: "ukuran", dari: [18.3, 0], ke: [18.3, 4.3], sisi: "kanan", nilai: 4.3, asal: "dugaan", sumber: "Titik ukur belum pasti" },
    { jenis: "kemiringan", dari: [2.21, 1.6], ke: [17.33, 3.38] },
  ],
};
const ramp = { judul: "Ramp U", tampak: [samping], catatan: [{ teks: "Batas 1:10 perlu dicocokkan.", asal: "dugaan", sumber: "Permen PUPR 14/2017" }] };
const valid = (raw: Record<string, unknown> = ramp): SketchSpec => { const r = checkSketch(raw); assert.ok(r.ok, r.ok ? "" : r.error); return r.spec; };
const kotak = { jenis: "bidang", titik: [[0, 0], [4, 0], [4, 3], [0, 3]] };
const one = (...elemen: unknown[]) => ({ judul: "Uji", tampak: [{ nama: "Denah", elemen: [kotak, ...elemen] }] });
const measure = (s: string, size: number) => s.length * size * 0.56;
const lay = (v: SketchView, width = 700, camera = { z: 1, x: 0, y: 0 }): Layout => layoutView(v, { width, maxHeight: 420, size: 13, measure, lang: "id", camera });
const words = (l: Layout) => l.shapes.flatMap((s) => (s.k === "text" ? [s] : []));

function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: "NRT" | "WPB" | "ALL") => ({ id: Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@t.id`, agency).lastInsertRowid), name, agency });
  const wawan = user("Wawan", "WPB"), wira = user("Wira", "WPB"), ana = user("Ana", "NRT");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Piataland')").run().lastInsertRowid);
  const p = createProject(db, { agency: "WPB", clientId: c, title: "Resto Piataland", kind: "proyek", year: 2026 });
  const open = (u: { id: number; agency: "NRT" | "WPB" | "ALL" }, scope: Scope = { kind: "umum" }) => {
    const turn = startTurn(db, { user: u, scope, chatId: null, text: "gambarkan" });
    assert.ok(turn.ok);
    return { turn, chat: { kind: scope.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: scope.kind === "proyek" ? scope.projectId : null } };
  };
  return { db, wawan, wira, ana, p, open };
}

test("isian: angka ukuran harus sama dengan yang tergambar", () => {
  const bad = (raw: Record<string, unknown>, re: RegExp) => { const r = checkSketch(raw); assert.ok(!r.ok, "harus ditolak"); assert.match(r.error, re); };
  const dim = { jenis: "ukuran", dari: [0, 0], ke: [4, 0], nilai: 4, ...src };
  assert.ok(checkSketch(one(dim)).ok);
  assert.ok(checkSketch(one({ ...dim, nilai: 4.005 })).ok, "selisih pembulatan");
  bad(one({ ...dim, nilai: 4.3 }), /tidak sama dengan panjang yang tergambar \(4 m/);
  bad(one({ ...dim, asal: undefined }), /asal/);
  bad(one({ ...dim, sumber: "" }), /sumber/);
  bad(one({ jenis: "teks", di: [1, 1], teks: "Lebar 1,20 m" }), /asal/);
  bad(one({ ...kotak, label: "Kolom 20x20" }), /label tidak boleh memuat ukuran/);
  assert.ok(checkSketch(one({ jenis: "teks", di: [1, 1], teks: "Jalur 2" })).ok, "nomor biasa bukan ukuran");
  bad(one({ jenis: "kemiringan", dari: [0, 0], ke: [4, 0] }), /kemiringan/);
  bad(one({ jenis: "svg", isi: "<script>" }), /jenis harus/);
  bad(one({ jenis: "garis", titik: [[0, 0], [NaN, 1]] }), /titik ke-2/);
  bad(one({ jenis: "garis", titik: [[0, 0], [1e12, 1]] }), /titik ke-2/);
  bad(one({ jenis: "lingkaran", pusat: [0, 0], jari: 0 }), /jari/);
  bad(one(...Array.from({ length: 60 }, () => kotak)), /1 sampai 60/);
  bad({ judul: "", tampak: [] }, /judul/);
  bad({ judul: "X", tampak: [] }, /tampak/);
  bad({ judul: "X", tampak: [{ nama: "A", elemen: [{ jenis: "teks", di: [0, 0], teks: "Halo" }] }] }, /belum ada bentuk/);
});

test("kemiringan dihitung aplikasi, naik ke kiri maupun ke kanan", () => {
  assert.equal(slopeText(slopeOf([2.21, 1.6], [17.33, 3.38])!, "id"), "6,7° · 1:8,5 · 11,8%");
  assert.deepEqual(slopeOf([17.11, 0], [2.21, 1.6]), slopeOf([0, 0], [14.899999999999999, 1.6]));
  assert.equal(slopeText(slopeOf([0, 0], [10, 1])!, "en"), "5.7° · 1:10 · 10%");
});

test("tata letak: skala sama di kedua arah, semua di dalam kanvas, tulisan tidak bertumpuk", () => {
  for (const width of [300, 700, 1200]) {
    const l = lay(valid().tampak[0], width);
    const box = words(l).map((s) => {
      const w = measure(s.text, s.size), up = s.rot === -90;
      return { t: s.text, x0: s.x - (up ? s.size : w) / 2, x1: s.x + (up ? s.size : w) / 2, y0: s.y - (up ? w : s.size) / 2, y1: s.y + (up ? w : s.size) / 2 };
    });
    for (const b of box) assert.ok(b.x0 >= -1 && b.x1 <= width + 1 && b.y0 >= -1 && b.y1 <= l.height + 1, `${width}: ${b.t} keluar kanvas ${JSON.stringify(b)} ${l.height}`);
    box.forEach((a, i) => box.slice(i + 1).forEach((b) => assert.ok(!(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1), `${width}: ${a.t} menimpa ${b.t}`)));
    // Tidak ada angka yang hilang: yang tidak muat menjadi nomor dengan teksnya.
    assert.equal(words(l).length + l.more.length, 8, `${width}`);
  }
  const l = lay(checkSketchView({ jenis: "garis", titik: [[0, 0], [3, 3]] }));
  const nums = (l.shapes.at(-1) as { d: string }).d.match(/-?[\d.]+/g)!.map(Number);
  assert.ok(Math.abs((nums[2] - nums[0]) - (nums[1] - nums[3])) < 0.3, "x dan y memakai skala yang sama");
});
const checkSketchView = (e: unknown) => valid(one(e)).tampak[0];

test("tata letak: ukuran bersebelahan sebaris, ukuran total di luarnya, perbesaran memberi ruang", () => {
  const at = (l: Layout, t: string) => words(l).find((s) => s.text === t)!;
  const l = lay(valid().tampak[0], 1200);
  assert.equal(at(l, "2,21 m").y, at(l, "14,90 m").y);
  assert.ok(at(l, "= 17,11 m").y > at(l, "14,90 m").y);
  const big = lay(valid().tampak[0], 1200, { z: 4, x: 0, y: 0 });
  assert.equal(big.height, l.height, "tinggi kanvas tidak ikut berubah");
  assert.equal(at(big, "14,90 m").size, 13, "ukuran tulisan tetap");
});

test("tanda asal angka dan keterangan", () => {
  const s = valid(), t = words(lay(s.tampak[0], 1200)).map((x) => x.text);
  assert.ok(t.includes("3,38 m") && t.includes("= 17,11 m") && t.includes("? 4,30 m"));
  assert.deepEqual(legendOf(s), { calc: true, guess: true, usulan: false, masalah: false });
  assert.deepEqual(sourceLines(s, "id").map((x) => x.text), ["17,11 m: 2,21 + 14,90", "4,30 m: Titik ukur belum pasti"]);
});

test("PNG: tulisan menjadi bentuk huruf, bukan teks atau isian mentah", async () => {
  const s = valid({ ...ramp, judul: 'A </svg><script>alert(1)</script> "&' });
  const { svg, width, height } = sketchSvg(s);
  assert.doesNotMatch(svg, /<script|<text|NaN|undefined/);
  const meta = await sharp(await sketchPng(s)).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["png", width, height]);
  assert.doesNotMatch(sketchName(s), /[/\\:*?"<>|]/);
});

test("akses mengikuti percakapan; hapus percakapan atau batal giliran ikut menghapus gambar", () => {
  const { db, wawan, wira, ana, p, open } = seed();
  const a = open(wawan), r = createSketch(db, wawan, a.chat, ramp);
  assert.ok(r.ok);
  assert.ok(getSketch(db, wawan, r.id));
  assert.equal(getSketch(db, wira, r.id), null, "chat umum privat");
  assert.equal(getSketch(db, wawan, 999), null);
  const b = open(wawan, { kind: "proyek", projectId: p.id }), q = createSketch(db, wawan, b.chat, ramp);
  assert.ok(q.ok);
  assert.ok(getSketch(db, wira, q.id), "chat proyek untuk divisinya");
  assert.equal(getSketch(db, ana, q.id), null, "divisi lain");
  assert.ok(!readSketch(db, a.chat, q.id).ok, "gambar percakapan lain tidak terbaca AI");
  undoTurn(db, a.turn);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_sketches WHERE id=?").pluck().get(r.id), 0);
  db.prepare("DELETE FROM assistant_chats WHERE id=?").run(b.turn.chatId);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_sketches").pluck().get(), 0);
});

test("alat buat_gambar: batas per pertanyaan, revisi, kode proyek tidak tampil", async () => {
  const { db, wawan, p, open } = seed();
  const { turn, chat } = open(wawan);
  const run = (name: string, i: unknown, extra = {}) => runTool(db, wawan, { ...chat, ...extra }, name, i, TODAY);
  const first = run("buat_gambar", { ...ramp, judul: `Ramp ${p.code}` });
  assert.equal(first.error, false);
  assert.match(first.text, /tampil di bawah jawabanmu\. .*6,7° · 1:8,5/);
  assert.equal(chatSketches(db, turn.chatId)[0].spec.judul, "Ramp Resto Piataland");
  assert.equal(run("buat_gambar", { judul: "Salah" }).error, true);
  const back = run("baca_gambar", { id: chatSketches(db, turn.chatId)[0].id });
  assert.match(run("buat_gambar", JSON.parse(back.text), { whatsapp: true }).text, /dikirim sebagai foto/);
  assert.equal(chatSketches(db, turn.chatId).length, MAX_SKETCH_PER_TURN);
  assert.match(run("buat_gambar", ramp).text, /Maksimal/);
  assert.equal(run("baca_gambar", {}).text.split("\n").length, 2);
  const { photos, failed } = await turnPhotos(db, turn);
  assert.equal(failed, false);
  assert.deepEqual(photos.map((x) => [x.title, x.body.subarray(1, 4).toString()]), [["Ramp Resto Piataland", "PNG"], ["Ramp Resto Piataland", "PNG"]]);
});
