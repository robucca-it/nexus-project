import { test } from "node:test";
import assert from "./assertId.ts";
import { DOC_LIMITS, BRIEF_LIMITS, MAX_BRIEF_FILES, MAX_BRIEF_FILE_BYTES, MAX_BRIEF_PDF_PAGES, MAX_BRIEF_TOTAL_BYTES, checkBriefFiles, pdfPagesHint, sniffBrief } from "../lib/briefFiles.ts";
import { addFiles, addFolder } from "../lib/ui/pickFiles.ts";

const pdf = (pages: number, pad = 0) => Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count ${pages} >>\nendobj\n${" ".repeat(pad)}%%EOF\n`, "latin1");
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
const webp = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");

test("jenis berkas dikenali dari isinya, bukan dari nama", () => {
  assert.equal(sniffBrief(pdf(1)), "application/pdf");
  assert.equal(sniffBrief(png), "image/png");
  assert.equal(sniffBrief(jpg), "image/jpeg");
  assert.equal(sniffBrief(webp), "image/webp");
  assert.equal(sniffBrief(Buffer.from("GIF89a....")), null, "GIF tidak diterima");
  assert.equal(sniffBrief(Buffer.from("halo ini teks biasa")), null);
  assert.equal(sniffBrief(Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1")), null, "RIFF selain WebP ditolak");
  assert.equal(sniffBrief(Buffer.alloc(0)), null);
});

test("jumlah halaman PDF: /Count terbesar di simpul /Pages, null bila tidak terlihat", () => {
  assert.equal(pdfPagesHint(pdf(12)), 12);
  // Pohon halaman bertingkat: akar memuat jumlah total.
  const nested = Buffer.from("%PDF-1.4\n<< /Count 80 /Kids [4 0 R 5 0 R] /Type /Pages >>\n<< /Type /Pages /Parent 2 0 R /Count 40 /Kids [] >>\n", "latin1");
  assert.equal(pdfPagesHint(nested), 80);
  // /Count milik daftar isi (outline) yang jauh dari simpul halaman tidak ikut dihitung.
  const outline = Buffer.from(`%PDF-1.4\n<< /Type /Outlines /Count 900 >>\n${" ".repeat(400)}<< /Type /Pages /Count 3 /Kids [] >>\n`, "latin1");
  assert.equal(pdfPagesHint(outline), 3);
  // /Type /Page (satu halaman) bukan simpul /Pages.
  assert.equal(pdfPagesHint(Buffer.from("%PDF-1.5\n<< /Type /Page /Parent 2 0 R >>\n", "latin1")), null);
});

test("pemeriksaan berkas brief: jumlah, ukuran, jenis, halaman", () => {
  const ok = checkBriefFiles([{ name: "  Brief\u0000 Kopi.pdf ", data: pdf(MAX_BRIEF_PDF_PAGES) }, { name: "chat.png", data: png }, { name: "", data: jpg }]);
  assert.ok(ok.ok);
  assert.deepEqual(ok.files.map((f) => [f.name, f.mime]), [["Brief  Kopi.pdf", "application/pdf"], ["chat.png", "image/png"], ["berkas", "image/jpeg"]]);
  assert.deepEqual(checkBriefFiles([]), { ok: true, files: [] });

  const many = checkBriefFiles(Array.from({ length: MAX_BRIEF_FILES + 1 }, (_, i) => ({ name: `${i}.png`, data: png })));
  assert.ok(!many.ok && /Maksimal 5 file/.test(many.error));
  const big = checkBriefFiles([{ name: "besar.pdf", data: pdf(1, MAX_BRIEF_FILE_BYTES) }]);
  assert.ok(!big.ok && /"besar\.pdf" terlalu besar/.test(big.error));
  const total = checkBriefFiles([{ name: "a.pdf", data: pdf(1, 6 * 1024 * 1024) }, { name: "b.pdf", data: pdf(1, MAX_BRIEF_TOTAL_BYTES - 6 * 1024 * 1024) }]);
  assert.ok(!total.ok && /Total ukuran file melebihi batas/.test(total.error));
  const fake = checkBriefFiles([{ name: "brief.pdf", data: Buffer.from("ini sebenarnya teks") }]);
  assert.ok(!fake.ok && /bukan file PDF, JPG, PNG, atau WebP/.test(fake.error));
  const long = checkBriefFiles([{ name: "profil.pdf", data: pdf(MAX_BRIEF_PDF_PAGES + 1) }]);
  assert.ok(!long.ok && /berisi 51 halaman/.test(long.error));
  // Jumlah halaman tidak terbaca: tidak ditolak (pagar kerasnya ukuran dan pagu biaya).
  assert.ok(checkBriefFiles([{ name: "x.pdf", data: Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1") }]).ok);
});

test("pemilih file: batas jumlah, ukuran, jenis, dan total sebelum dikirim", () => {
  const f = (name: string, size: number, type = "application/pdf") => ({ name, size, type }) as File;
  const mb = 1024 * 1024;
  assert.deepEqual(addFiles([], [f("a.pdf", mb), f("b.png", mb, "image/png")], BRIEF_LIMITS).files.map((x) => x.name), ["a.pdf", "b.png"]);
  const doc = addFiles([], [f("a.docx", mb, "application/msword"), f("b.pdf", mb)], BRIEF_LIMITS);
  assert.deepEqual([doc.files.length, doc.problem], [1, '"a.docx" bukan file PDF, JPG, PNG, atau WebP.']);
  assert.match(addFiles([], [f("a.pdf", 8 * mb)], BRIEF_LIMITS).problem!, /terlalu besar/);
  assert.match(addFiles([f("a.pdf", 6 * mb)], [f("b.pdf", 6 * mb)], BRIEF_LIMITS).problem!, /Total ukuran file/);
  assert.match(addFiles(Array.from({ length: 5 }, (_, i) => f(`${i}.pdf`, 1)), [f("x.pdf", 1)], BRIEF_LIMITS).problem!, /Maksimal 5 file/);

  const all = addFolder([f("lama.pdf", 1)], [f(".DS_Store", 1, ""), f("1.png", 1, "image/png"), f("a.docx", 1, "application/msword"), f("2.pdf", 1)], BRIEF_LIMITS);
  assert.deepEqual(all.files.map((x) => x.name), ["lama.pdf", "2.pdf", "1.png"], "PDF didahulukan");
  assert.equal(all.problem, "Jenis file tidak didukung: a.docx.");
  assert.equal(addFolder([], [f(".DS_Store", 1, ""), f("2.pdf", 1)], BRIEF_LIMITS).problem, null);
  assert.match(addFolder([], [f(".DS_Store", 1, "")], BRIEF_LIMITS).problem!, /kosong/);
  const many = addFolder([], [...Array.from({ length: 9 }, (_, i) => f(`${i}.png`, 1, "image/png")), f("x.pdf", 1)], BRIEF_LIMITS);
  assert.deepEqual([many.files.length, many.files[0].name], [5, "x.pdf"]);
  assert.match(many.problem!, /^5 file tidak ditambahkan/);

  // Dokumen brand: font dan Office sering tanpa jenis dari browser, jadi dikenali dari akhiran namanya.
  const brand = addFolder([], [f("Blauer.TTF", 1, ""), f("pitch.pptx", 1, ""), f("logo.ai", 1, "application/postscript"), f("klip.mp4", 1, "video/mp4")], DOC_LIMITS);
  assert.deepEqual([brand.files.length, brand.problem], [3, "Jenis file tidak didukung: klip.mp4."]);
  assert.match(addFiles([], [f("klip.mp4", 1, "video/mp4")], DOC_LIMITS).problem!, /bukan file PDF, gambar, font/);
});
