import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb, createProject } from "../lib/db.ts";
import {
  addSlide, createDeck, deckImages, deleteDeck, deleteSlide, getDeck, insertDeckDraft, listDecks, MAX_SLIDE_BODY, MAX_SLIDE_LINES, MAX_SLIDES,
  moveSlide, renameDeck, saveSlide, slideBlocks,
} from "../lib/decks.ts";

function seed() {
  const db = openDb(":memory:");
  const user = Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES ('Wira', 'wira@test.id', 'x', 'WPB', 'staff')").run().lastInsertRowid);
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const p1 = createProject(db, { agency: "WPB", clientId: c, title: "Kafe Baru", kind: "proyek", year: 2026 }).id;
  const p2 = createProject(db, { agency: "NRT", clientId: c, title: "SMM Kopi", kind: "retainer", year: 2026 }).id;
  const file = (projectId: number, name: string, mime: string, status = "ready") =>
    Number(db.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, status) VALUES (?, ?, ?, ?, 10, ?, ?)").run(projectId, name, `projects/${projectId}/${name}`, mime, user, status).lastInsertRowid);
  return { db, user, p1, p2, file };
}
const titles = (d: ReturnType<typeof getDeck>) => d?.slides.map((s) => s.title);

test("dek presentasi: buat, ganti nama, hapus, terikat pada proyeknya", () => {
  const { db, user, p1, p2 } = seed();
  assert.equal(createDeck(db, p1, user, "   ").ok, false);
  const a = createDeck(db, p1, user, "  Presentasi   konsep  ");
  assert.ok(a.ok);
  assert.deepEqual(listDecks(db, p1).map((d) => [d.title, d.slides, d.creator, d.ai_generated]), [["Presentasi konsep", 1, "Wira", 0]]);
  assert.deepEqual(titles(getDeck(db, p1, a.id)), ["Presentasi konsep"], "dek baru langsung punya slide sampul");
  assert.equal(getDeck(db, p2, a.id), null, "dek tidak terbaca lewat proyek lain");
  assert.equal(renameDeck(db, p2, a.id, "Dibajak").ok, false);
  assert.equal(addSlide(db, p2, a.id).ok, false);
  assert.equal(deleteDeck(db, p2, a.id), false);
  assert.ok(renameDeck(db, p1, a.id, "Konsep kafe").ok);
  assert.equal(renameDeck(db, p1, a.id, "").ok, false);
  assert.equal(listDecks(db, p1)[0].title, "Konsep kafe");
  assert.equal(deleteDeck(db, p1, a.id), true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM deck_slides").pluck().get(), 0, "slide ikut terhapus");
});

test("slide: isi dibatasi, urutan bisa digeser, slide terakhir tidak bisa dihapus", () => {
  const { db, user, p1, p2 } = seed();
  const d = createDeck(db, p1, user, "Konsep");
  assert.ok(d.ok);
  const cover = getDeck(db, p1, d.id)!.slides[0].id;
  const s2 = addSlide(db, p1, d.id), s3 = addSlide(db, p1, d.id);
  assert.ok(s2.ok && s3.ok);
  assert.ok(saveSlide(db, p1, d.id, s2.id, { title: "  Latar   belakang ", body: "Baris satu\r\n\r\n\r\n\r\n- butir  a\n- butir b  ", fileId: null }).ok);
  assert.ok(saveSlide(db, p1, d.id, s3.id, { title: "Langkah berikutnya", body: null, fileId: null }).ok);
  assert.deepEqual(getDeck(db, p1, d.id)!.slides.map((s) => [s.title, s.body]), [["Konsep", ""], ["Latar belakang", "Baris satu\n\n- butir a\n- butir b"], ["Langkah berikutnya", ""]]);

  assert.match((saveSlide(db, p1, d.id, s2.id, { title: "x", body: "a".repeat(MAX_SLIDE_BODY + 1), fileId: null }) as { error: string }).error, /kepanjangan/);
  assert.match((saveSlide(db, p1, d.id, s2.id, { title: "x", body: Array(MAX_SLIDE_LINES + 1).fill("- a").join("\n"), fileId: null }) as { error: string }).error, /Maks 8 baris/);
  assert.equal(getDeck(db, p1, d.id)!.slides[1].title, "Latar belakang", "isi yang ditolak tidak menimpa");
  assert.equal(saveSlide(db, p2, d.id, s2.id, { title: "Dibajak", body: null, fileId: null }).ok, false, "lewat proyek lain ditolak");
  const other = createDeck(db, p1, user, "Dek lain");
  assert.ok(other.ok);
  assert.equal(saveSlide(db, p1, other.id, s2.id, { title: "Salah dek", body: null, fileId: null }).ok, false, "slide tidak bisa diubah lewat dek lain");

  assert.ok(moveSlide(db, p1, d.id, s3.id, -1).ok);
  assert.deepEqual(titles(getDeck(db, p1, d.id)), ["Konsep", "Langkah berikutnya", "Latar belakang"]);
  assert.ok(moveSlide(db, p1, d.id, cover, -1).ok, "di ujung: tidak terjadi apa-apa");
  assert.ok(moveSlide(db, p1, d.id, cover, 1).ok);
  assert.deepEqual(titles(getDeck(db, p1, d.id)), ["Langkah berikutnya", "Konsep", "Latar belakang"]);
  assert.deepEqual(getDeck(db, p1, d.id)!.slides.map((s) => s.position), [1, 2, 3]);
  assert.equal(moveSlide(db, p1, other.id, s3.id, 1).ok, false);

  assert.ok(deleteSlide(db, p1, d.id, cover).ok);
  assert.ok(deleteSlide(db, p1, d.id, s2.id).ok);
  assert.match((deleteSlide(db, p1, d.id, s3.id) as { error: string }).error, /Minimal harus ada satu slide/);
  for (let i = 1; i < MAX_SLIDES; i++) assert.ok(addSlide(db, p1, d.id).ok);
  assert.equal(addSlide(db, p1, d.id).ok, false, "batas jumlah slide");
});

test("gambar slide: hanya berkas gambar proyek yang sama; berkas dihapus, slide tetap ada tanpa gambar", () => {
  const { db, user, p1, p2, file } = seed();
  const img = file(p1, "fasad.jpg", "image/jpeg"), pdf = file(p1, "kontrak.pdf", "application/pdf");
  const foreign = file(p2, "feed.png", "image/png"), pending = file(p1, "belum.png", "image/png", "pending");
  assert.deepEqual(deckImages(db, p1).map((f) => f.name), ["fasad.jpg"], "pilihan gambar: hanya gambar siap milik proyek ini");
  const d = createDeck(db, p1, user, "Konsep");
  assert.ok(d.ok);
  const s = getDeck(db, p1, d.id)!.slides[0].id;
  for (const bad of [pdf, foreign, pending, 9999]) assert.equal(saveSlide(db, p1, d.id, s, { title: "Sampul", body: null, fileId: bad }).ok, false);
  assert.ok(saveSlide(db, p1, d.id, s, { title: "Sampul", body: null, fileId: img }).ok);
  assert.equal(getDeck(db, p1, d.id)!.slides[0].file_id, img);
  db.prepare("UPDATE files SET status='pending' WHERE id=?").run(img);
  assert.equal(getDeck(db, p1, d.id)!.slides[0].file_id, null, "berkas yang tidak siap tidak ditampilkan");
  db.prepare("DELETE FROM files WHERE id=?").run(img);
  assert.deepEqual(getDeck(db, p1, d.id)!.slides.map((x) => [x.title, x.file_id]), [["Sampul", null]]);
});

test("kerangka dari AI: hanya judul dan butir yang masuk, dipotong ke batas slide, bertanda draf AI", () => {
  const { db, user, p1 } = seed();
  assert.equal(insertDeckDraft(db, p1, user, { title: "Kosong", slides: [{ title: "  ", points: ["a"] }] }).ok, false);
  const long = "kata ".repeat(60).trim();
  const r = insertDeckDraft(db, p1, user, {
    title: "  Presentasi\nkonsep  ",
    slides: [
      { title: "Sampul", points: [] },
      { title: "Ruang lingkup", points: ["  Area   duduk ", "", "Dapur\nterbuka", ...Array(12).fill("butir tambahan")] },
      { title: "Panjang", points: [long, long, long, long, long] },
      // Kolom liar dari model tidak punya tempat di tabel.
      { title: "Biaya", points: ["Lihat RAB"], price: 1000000, file_id: 5 } as { title: string; points: string[] },
    ],
  });
  assert.ok(r.ok);
  assert.equal(r.slides, 4);
  const d = getDeck(db, p1, r.id)!;
  assert.deepEqual([d.title, d.ai_generated], ["Presentasi konsep", 1]);
  assert.deepEqual([d.slides[0].title, d.slides[0].body], ["Sampul", ""]);
  assert.equal(d.slides[1].body.split("\n").length, MAX_SLIDE_LINES);
  assert.ok(d.slides[1].body.startsWith("- Area duduk\n- Dapur terbuka\n"));
  assert.ok(d.slides[2].body.length <= MAX_SLIDE_BODY && d.slides[2].body.split("\n").length < 5, "butir dibuang dari belakang sampai muat");
  assert.ok(d.slides.every((s) => s.file_id === null));
  for (const s of d.slides) assert.ok(saveSlide(db, p1, d.id, s.id, { title: s.title, body: s.body, fileId: null }).ok, "draf AI selalu bisa disimpan ulang apa adanya");
});

test("isi slide menjadi paragraf dan daftar butir, tanpa markup", () => {
  assert.deepEqual(slideBlocks("Pembuka\n- satu\n• dua\n\n* tiga\nPenutup <b>tebal</b>\n-bukan butir"), [
    { kind: "p", text: "Pembuka" },
    { kind: "list", items: ["satu", "dua", "tiga"] },
    { kind: "p", text: "Penutup <b>tebal</b>" },
    { kind: "p", text: "-bukan butir" },
  ]);
  assert.deepEqual(slideBlocks(""), []);
});
