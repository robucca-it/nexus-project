import { test } from "node:test";
import { inflateSync } from "node:zlib";
import assert from "./assertId.ts";
import { openDb, createProject } from "../lib/db.ts";
import { MAX_PDF_PER_TURN, attachInvoicePdf, chatPdfs, checkPdf, createPdf, getPdf, pdfHref, pdfText, readPdf, type PdfChat } from "../lib/pdfDocs.ts";
import { invoicePdf, specPdf } from "../lib/pdfRender.ts";
import { createInvoice, getInvoice, getProfile } from "../lib/invoices.ts";
import { turnPdfs } from "../lib/waAnswer.ts";
import { startTurn, undoTurn, type Scope } from "../lib/assistant.ts";

const TODAY = "2026-12-22";
function seed() {
  const db = openDb(":memory:");
  const user = (name: string, agency: "NRT" | "WPB" | "ALL") => ({
    id: Number(db.prepare("INSERT INTO users (name, email, password_hash, agency, role) VALUES (?, ?, 'x', ?, 'staff')").run(name, `${name}@t.id`, agency).lastInsertRowid), agency,
  });
  const ana = user("Ana", "NRT"), budi = user("Budi", "NRT"), wawan = user("Wawan", "WPB"), sasa = user("Sasa", "ALL");
  const c = Number(db.prepare("INSERT INTO clients (name) VALUES ('Kopi Senja')").run().lastInsertRowid);
  const nrt = createProject(db, { agency: "NRT", clientId: c, title: "SMM", kind: "retainer", year: 2026 });
  const wpb = createProject(db, { agency: "WPB", clientId: c, title: "Kafe", kind: "proyek", year: 2026 });
  const chat = (u: { id: number; agency: "NRT" | "WPB" | "ALL" }, scope: Scope = { kind: "umum" }) => {
    const turn = startTurn(db, { user: u, scope, chatId: null, text: "buat pdf" });
    assert.ok(turn.ok);
    return { turn, chat: { kind: scope.kind, chatId: turn.chatId, messageId: turn.messageId, projectId: scope.kind === "proyek" ? scope.projectId : null } as PdfChat };
  };
  return { db, ana, budi, wawan, sasa, nrt, wpb, chat };
}
const isi = [{ tipe: "paragraf", teks: "Terima kasih atas kepercayaannya." }];

/** Teks yang tergambar di PDF (pdfkit menulisnya sebagai hex di aliran terkompresi). */
function textOf(pdf: Buffer): string {
  const raw = pdf.toString("latin1");
  let out = "";
  for (const m of raw.matchAll(/stream\n([\s\S]*?)\nendstream/g)) {
    let s: string;
    try { s = inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { continue; }
    for (const tj of s.matchAll(/\[(.*?)\] TJ/g)) out += `${[...tj[1].matchAll(/<([0-9a-f]+)>/g)].map((h) => Buffer.from(h[1], "hex").toString("latin1")).join("")}\n`;
  }
  return out;
}
const pages = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Type \/Page\n/g) ?? []).length;

test("isian: invoice dan kwitansi ditolak, angka dan bentuk diperiksa", () => {
  const bad = (o: Record<string, unknown>, re: RegExp) => { const r = checkPdf({ judul: "Penawaran", isi, ...o }, TODAY); assert.ok(!r.ok); assert.match(r.error, re); };
  bad({ judul: "INVOICE" }, /buat_invoice/);
  bad({ judul: "Kwitansi" }, /buat_invoice/);
  bad({ judul: "" }, /judul/);
  bad({ isi: [] }, /kosong/);
  bad({ tanggal: "22-12-2026" }, /YYYY-MM-DD/);
  bad({ biaya: [{ uraian: "Desain", jumlah: 1 }] }, /harga/);
  bad({ biaya: [{ uraian: "Desain", jumlah: 0, harga: 1000 }] }, /jumlah/);
  bad({ biaya: [{ uraian: "Desain", jumlah: 1, harga: 1000 }], diskon: 2000 }, /Diskon/);
  bad({ isi: [{ tipe: "tabel", kolom: ["A", "B"], baris: [["1"]] }] }, /jumlah sel/);
  bad({ isi: [{ tipe: "paragraf", teks: "你好" }] }, /Latin/);
  const ok = checkPdf({ judul: "Penawaran", isi }, TODAY);
  assert.ok(ok.ok && ok.spec.date === TODAY && ok.spec.signs === null && ok.spec.bank === false);
});

test("teks: tanda baca dipadankan, emoji dibuang", () => {
  assert.equal(pdfText("A → B ≤ 5 “ok” 🎉Café"), "A -> B <= 5 “ok” Café");
});

test("kop surat mengikuti proyek; super admin wajib memilih; divisi lain tertutup", () => {
  const { db, ana, sasa, nrt, wpb, chat } = seed();
  const a = chat(ana).chat;
  assert.ok(createPdf(db, ana, a, { judul: "Surat", isi }, TODAY).ok);
  assert.equal(chatPdfs(db, a.chatId)[0].agency, "NRT");
  assert.ok(!createPdf(db, ana, a, { judul: "Surat", isi, divisi: "WPB" }, TODAY).ok);
  assert.ok(!createPdf(db, ana, a, { judul: "Surat", isi, kode_proyek: wpb.code }, TODAY).ok);
  const s = chat(sasa).chat;
  assert.ok(!createPdf(db, sasa, s, { judul: "Surat", isi }, TODAY).ok, "divisi belum jelas");
  assert.ok(createPdf(db, sasa, s, { judul: "Surat", isi, kode_proyek: wpb.code }, TODAY).ok);
  assert.equal(chatPdfs(db, s.chatId)[0].agency, "WPB");
  // Chat proyek NRT terlihat tim NRT: dokumen WPB tidak boleh menempel di sana.
  const p = chat(sasa, { kind: "proyek", projectId: nrt.id }).chat;
  assert.ok(!createPdf(db, sasa, p, { judul: "Surat", isi, kode_proyek: wpb.code }, TODAY).ok);
});

test("akses PDF mengikuti percakapan: chat umum privat, chat proyek untuk divisinya", () => {
  const { db, ana, budi, wawan, sasa, nrt, chat } = seed();
  const mine = createPdf(db, ana, chat(ana).chat, { judul: "Surat", isi }, TODAY);
  const team = createPdf(db, ana, chat(ana, { kind: "proyek", projectId: nrt.id }).chat, { judul: "Notulen", isi }, TODAY);
  assert.ok(mine.ok && team.ok);
  assert.ok(getPdf(db, ana, mine.id));
  for (const u of [budi, wawan, sasa]) assert.equal(getPdf(db, u, mine.id), null);
  assert.ok(getPdf(db, budi, team.id) && getPdf(db, sasa, team.id));
  assert.equal(getPdf(db, wawan, team.id), null);
  assert.equal(getPdf(db, ana, NaN), null);
});

test("batas per pertanyaan; giliran yang gagal ikut membuang PDF-nya", () => {
  const { db, ana, chat } = seed();
  const { chat: c, turn } = chat(ana);
  for (let n = 0; n < MAX_PDF_PER_TURN; n++) assert.ok(createPdf(db, ana, c, { judul: "Surat", isi }, TODAY).ok);
  assert.ok(!createPdf(db, ana, c, { judul: "Surat", isi }, TODAY).ok);
  undoTurn(db, turn);
  assert.equal(db.prepare("SELECT COUNT(*) FROM assistant_docs").pluck().get(), 0);
});

test("revisi: baca_pdf mengembalikan isian yang bisa dipakai ulang, hanya untuk chat itu", () => {
  const { db, ana, budi, chat } = seed();
  const c = chat(ana).chat;
  const raw = {
    judul: "Penawaran", kepada: "Robucca", bahasa: "en", nomor: "Q-1", rekening: true, diskon: 500, pajak_persen: 11, catatan: "Valid 14 days",
    isi: [{ tipe: "judul", teks: "Scope" }, { tipe: "daftar", butir: ["a", "b"], bernomor: true }, { tipe: "tabel", kolom: ["X", "Y"], baris: [["1", "2"]] }],
    biaya: [{ uraian: "Foto", jumlah: 1.5, satuan: "hari", harga: 1000 }], tanda_tangan: [{ sebagai: "PIHAK 1", nama: "Dio" }, { sebagai: "PIHAK 2", nama: "Hans" }],
  };
  const r = createPdf(db, ana, c, raw, TODAY);
  assert.ok(r.ok);
  const back = readPdf(db, c, r.id);
  assert.ok(back.ok);
  const again = createPdf(db, ana, c, JSON.parse(back.text), TODAY);
  assert.ok(again.ok);
  assert.deepEqual(getPdf(db, ana, again.id)!.spec, getPdf(db, ana, r.id)!.spec);
  assert.ok(!readPdf(db, chat(budi).chat, r.id).ok);
});

test("pdf_invoice: hanya invoice divisi sendiri; tautannya ke rute invoice", () => {
  const { db, ana, wawan, chat } = seed();
  const inv = createInvoice(db, { agency: "WPB", seq: "25", projectId: null, billedTo: "ROBUCCA", subject: "Furniture", issueDate: "2026-10-23", dueDate: null, note: null, discount: null, taxPct: null, paid: null, items: [{ description: "Meja", unit: "Pc", qty: "2", price: "700000" }] }, wawan.id);
  assert.ok(inv.ok);
  assert.ok(!attachInvoicePdf(db, ana, chat(ana).chat, "WPB-INV-0025-2026").ok);
  const c = chat(wawan).chat;
  assert.ok(attachInvoicePdf(db, wawan, c, "inv-0025-2026").ok);
  assert.equal(pdfHref(chatPdfs(db, c.chatId)[0]), `/invoice/${inv.id}/pdf`);
});

test("WhatsApp: file PDF giliran itu saja, dengan hak akses pengguna", async () => {
  const { db, ana, budi, chat } = seed();
  const { chat: c, turn } = chat(ana);
  assert.ok(createPdf(db, ana, c, { judul: "Penawaran", kepada: "A/B: Kafe", isi }, TODAY).ok);
  const files = await turnPdfs(db, ana, turn);
  assert.deepEqual(files.map((f) => f.name), ["NRT Penawaran - A B Kafe 2026-12-22.pdf"]);
  assert.equal(files[0].body.subarray(0, 5).toString(), "%PDF-");
  assert.equal((await turnPdfs(db, budi, turn)).length, 0);
  assert.equal((await turnPdfs(db, ana, { ...turn, messageId: turn.messageId + 1 })).length, 0);
});

test("PDF invoice memuat nomor, klien, dan total hitungan aplikasi", async () => {
  const { db, wawan } = seed();
  const r = createInvoice(db, { agency: "WPB", seq: "25", projectId: null, billedTo: "ROBUCCA SUHAT", subject: "Furniture", issueDate: "2026-10-23", dueDate: null, note: null, discount: "100000", taxPct: "11", paid: "300000", items: [{ description: "Meja", unit: "Pc", qty: "2", price: "700000" }] }, wawan.id);
  assert.ok(r.ok);
  const pdf = await invoicePdf(getInvoice(db, r.id)!, getProfile(db, "WPB"));
  const t = textOf(pdf);
  for (const s of ["INV-0025-2026", "ROBUCCA SUHAT", "Rp1.400.000", "-Rp100.000", "Rp143.000", "Rp1.443.000", "Rp1.143.000", "DRAFT"]) assert.ok(t.includes(s), s);
  assert.equal(pages(pdf), 1);
});

test("PDF panjang: semua baris tergambar, berpindah halaman, kepala tabel berulang", async () => {
  const { db } = seed();
  const c = checkPdf({
    judul: "Laporan", isi: [{ tipe: "paragraf", teks: "kata ".repeat(700) }, { tipe: "tabel", kolom: ["Nomor", "Uraian"], baris: Array.from({ length: 90 }, (_, n) => [`R${n}`, "x".repeat(120)]) }],
    biaya: [{ uraian: "Jasa", jumlah: 3, harga: 1_000_000 }],
  }, TODAY);
  assert.ok(c.ok);
  const pdf = await specPdf("NRT", c.spec, getProfile(db, "NRT"));
  const t = textOf(pdf);
  for (let n = 0; n < 90; n++) assert.ok(t.includes(`R${n}\n`), `baris ${n}`);
  assert.ok(pages(pdf) >= 4);
  assert.ok((t.match(/^NOMOR$/gm) ?? []).length >= 3);
  assert.ok(t.includes("Rp3.000.000") && t.includes(`Halaman 1/${pages(pdf)}`));
});
