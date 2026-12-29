// PDF yang dibuat lewat Sora: dokumen berkop surat bergaya invoice (penawaran, surat, notulen, berita acara,
// brief, laporan) dan kartu ke PDF invoice yang sudah ada. Modul ini memeriksa isian AI dan menyimpannya;
// gambarnya dibuat lib/pdfRender.ts. Tidak bergantung pada Next.js.
//
// Membuat PDF tidak mengubah data mana pun dan tidak mengirim apa pun, jadi tidak perlu persetujuan. Pagar:
// - Invoice resmi (bernomor) tidak bisa dibuat dari sini: tetap lewat menu Invoice atau usulan buat_invoice.
// - Jumlah per baris, subtotal, pajak, dan total dihitung kode, bukan AI.
// - Dokumen mengikuti hak akses percakapannya.
import type { DB } from "./db.ts";
import { AGENCIES, isKey, type Agency } from "./config.ts";
import { getChat } from "./assistant.ts";
import { qtyText, rupiah } from "./assistantChanges.ts";
import { MAX_LINE_TOTAL, lineTotal, parsePrice, parseQty } from "./budget.ts";
import { getInvoice, listInvoices, parseTaxPct } from "./invoices.ts";
import { isIsoDate } from "./util.ts";

export type PdfBlock =
  | { t: "judul"; text: string }
  | { t: "paragraf"; text: string }
  | { t: "daftar"; items: string[]; numbered: boolean }
  | { t: "tabel"; head: string[]; rows: string[][] };
export type PdfCost = { description: string; unit: string | null; qty_milli: number; unit_price: number };
export type PdfSpec = {
  lang: "id" | "en"; title: string; no: string | null; date: string; to: string | null; subject: string | null; project: string | null;
  blocks: PdfBlock[]; costs: PdfCost[]; discount: number; tax_bp: number; note: string | null; bank: boolean;
  /** null = satu tanda tangan bawaan divisi. */
  signs: { role: string; name: string }[] | null;
};

export const MAX_PDF_PER_TURN = 3;
const MAX_BLOCKS = 60, MAX_LIST = 60, MAX_COLS = 6, MAX_ROWS = 100, MAX_COSTS = 100;

type PdfUser = { id: number; agency: Agency | "ALL" };
export type PdfChat = { kind: "proyek" | "brand" | "umum"; chatId: number; messageId: number; projectId: number | null; brandId?: number | null };
type Fail = { ok: false; error: string };
const no = (error: string): Fail => ({ ok: false, error });

// ---------- Huruf ----------

// PDF memakai huruf bawaan (Helvetica/Times) yang hanya mengenal Windows-1252.
const EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
const SWAP: Record<string, string> = { "→": "->", "⇒": "->", "←": "<-", "≤": "<=", "≥": ">=", "−": "-", "‑": "-", "‐": "-", "‒": "–", "―": "—", "●": "•", "▪": "•", "◦": "•", "″": "\"", "′": "'", "≈": "±", "₂": "2" };
const drawable = (c: string) => { const n = c.codePointAt(0)!; return (n >= 0x20 && n <= 0x7e) || (n >= 0xa1 && n <= 0xff) || EXTRA.includes(c); };

/** Teks yang aman digambar: tanda baca dipadankan, emoji dan karakter kontrol dibuang, huruf tak dikenal jadi "?". */
export function pdfText(s: string): string {
  let out = "";
  for (const c of s.normalize("NFC")) {
    if (drawable(c)) out += c;
    else if (/\s/.test(c)) out += c === "\n" ? "\n" : " ";
    else if (SWAP[c]) out += SWAP[c];
    else {
      const base = [...c.normalize("NFKD")].filter(drawable).join("");
      out += base || (/\p{L}|\p{N}/u.test(c) ? "?" : "");
    }
  }
  return out;
}
/** Ada huruf (mis. Arab, Mandarin) yang tidak bisa digambar? */
const hasForeign = (s: string) => [...s.normalize("NFC")].some((c) => /\p{L}/u.test(c) && pdfText(c) === "?");

// ---------- Periksa isian ----------

const line = (v: unknown, max: number) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (v: unknown, max: number) => (typeof v === "string" ? v : "").replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;

/** Isian alat buat_pdf -> spec yang siap digambar. Pesan galat ditujukan untuk AI. */
export function checkPdf(raw: Record<string, unknown>, today: string): { ok: true; spec: PdfSpec } | Fail {
  const title = line(raw.judul, 60);
  if (!title) return no("Isi judul dokumen, mis. Penawaran.");
  if (/invoice|faktur|kwitansi|kuitansi|receipt/i.test(title))
    return no("Invoice dan bukti pembayaran tidak dibuat lewat buat_pdf supaya nomornya tetap resmi. Invoice yang sudah ada: pdf_invoice. Invoice baru: usulkan_perubahan jenis buat_invoice.");
  const date = line(raw.tanggal, 10) || today;
  if (!isIsoDate(date)) return no("Tanggal harus YYYY-MM-DD.");

  const blocks: PdfBlock[] = [];
  const isi = Array.isArray(raw.isi) ? raw.isi : [];
  if (isi.length > MAX_BLOCKS) return no(`Maksimal ${MAX_BLOCKS} bagian isi.`);
  for (const [n, v] of isi.entries()) {
    const b = obj(v);
    const at = `isi ke-${n + 1}`;
    if (b.tipe === "judul" || b.tipe === "paragraf") {
      const text = b.tipe === "judul" ? line(b.teks, 150) : para(b.teks, 4000);
      if (!text) return no(`${at}: teks kosong.`);
      blocks.push({ t: b.tipe, text });
    } else if (b.tipe === "daftar") {
      const items = (Array.isArray(b.butir) ? b.butir : []).map((x) => line(x, 600)).filter(Boolean);
      if (!items.length || items.length > MAX_LIST) return no(`${at}: isi butir (1 sampai ${MAX_LIST}).`);
      blocks.push({ t: "daftar", items, numbered: b.bernomor === true });
    } else if (b.tipe === "tabel") {
      const head = (Array.isArray(b.kolom) ? b.kolom : []).map((x) => line(x, 60));
      const rows = (Array.isArray(b.baris) ? b.baris : []).map((r) => (Array.isArray(r) ? r : []).map((x) => line(x, 300)));
      if (!head.length || head.length > MAX_COLS) return no(`${at}: tabel butuh 1 sampai ${MAX_COLS} kolom.`);
      if (!rows.length || rows.length > MAX_ROWS) return no(`${at}: tabel butuh 1 sampai ${MAX_ROWS} baris.`);
      if (rows.some((r) => r.length !== head.length)) return no(`${at}: jumlah sel tiap baris harus sama dengan jumlah kolom (${head.length}).`);
      blocks.push({ t: "tabel", head, rows });
    } else return no(`${at}: tipe harus judul, paragraf, daftar, atau tabel.`);
  }

  const costs: PdfCost[] = [];
  const biaya = Array.isArray(raw.biaya) ? raw.biaya : [];
  if (biaya.length > MAX_COSTS) return no(`Maksimal ${MAX_COSTS} baris biaya.`);
  for (const [n, v] of biaya.entries()) {
    const b = obj(v);
    const description = line(b.uraian, 300);
    const q = parseQty(qtyText(b.jumlah)), p = parsePrice(rupiah(b.harga));
    if (!description || !q.ok || !q.value || !p.ok || p.value === null || (lineTotal(q.value, p.value) ?? 0) > MAX_LINE_TOTAL)
      return no(`Biaya ke-${n + 1}: isi uraian, jumlah (lebih dari 0), dan harga (Rupiah bulat). Tanyakan ke pengguna bila belum ada.`);
    costs.push({ description, unit: line(b.satuan, 30) || null, qty_milli: q.value, unit_price: p.value });
  }
  const subtotal = costs.reduce((s, c) => s + (lineTotal(c.qty_milli, c.unit_price) ?? 0), 0);
  let discount = 0;
  if (raw.diskon !== undefined && raw.diskon !== null) {
    const d = rupiah(raw.diskon);
    if (d === null || Number(d) > subtotal) return no("Diskon harus Rupiah bulat dan tidak melebihi subtotal.");
    discount = Number(d);
  }
  const tax = parseTaxPct(line(raw.pajak_persen, 8));
  if (!tax.ok) return no("pajak_persen harus angka 0 sampai 100.");
  if (!blocks.length && !costs.length) return no("Isi dokumen kosong: isi `isi` atau `biaya`.");

  let signs: PdfSpec["signs"] = null;
  if (Array.isArray(raw.tanda_tangan)) {
    if (raw.tanda_tangan.length > 3) return no("Maksimal 3 tanda tangan.");
    signs = raw.tanda_tangan.map((v) => ({ role: line(obj(v).sebagai, 60), name: line(obj(v).nama, 60) }));
  }
  const spec: PdfSpec = {
    lang: raw.bahasa === "en" ? "en" : "id", title, no: line(raw.nomor, 60) || null, date, to: line(raw.kepada, 200) || null,
    subject: line(raw.perihal, 200) || null, project: null, blocks, costs, discount, tax_bp: tax.value, note: para(raw.catatan, 2000) || null,
    bank: raw.rekening === true, signs,
  };
  if (hasForeign(JSON.stringify(spec))) return no("PDF baru mendukung huruf Latin. Tulis ulang teks beraksara lain dengan huruf Latin, dan beri tahu pengguna.");
  return { ok: true, spec };
}

// ---------- Simpan dan baca ----------

/** Divisi dokumen. Chat proyek/brand terlihat seluruh divisinya, jadi divisinya mengikuti chat itu. */
function chatAgency(conn: DB, chat: PdfChat): Agency | null {
  const id = chat.kind === "proyek" ? chat.projectId : chat.kind === "brand" ? chat.brandId : null;
  if (!id) return null;
  return (conn.prepare(`SELECT agency FROM ${chat.kind === "proyek" ? "projects" : "brands"} WHERE id=?`).pluck().get(id) as Agency | undefined) ?? null;
}
const canSee = (u: PdfUser, a: string) => u.agency === "ALL" || u.agency === a;
const full = (conn: DB, chat: PdfChat) =>
  (conn.prepare("SELECT COUNT(*) FROM assistant_docs WHERE message_id=?").pluck().get(chat.messageId) as number) >= MAX_PDF_PER_TURN;
const OTHER_DIVISION = "Dokumen divisi lain hanya bisa dibuat di chat umum.";

export function createPdf(conn: DB, u: PdfUser, chat: PdfChat, raw: Record<string, unknown>, today: string): { ok: true; id: number; title: string } | Fail {
  if (full(conn, chat)) return no(`Maksimal ${MAX_PDF_PER_TURN} PDF per pertanyaan.`);
  const code = line(raw.kode_proyek, 40);
  const ag = u.agency === "ALL" ? null : u.agency;
  const p = (code
    ? conn.prepare("SELECT title, agency FROM projects WHERE code=? COLLATE NOCASE AND (? IS NULL OR agency=?)").get(code, ag, ag)
    : chat.kind === "proyek" ? conn.prepare("SELECT title, agency FROM projects WHERE id=? AND (? IS NULL OR agency=?)").get(chat.projectId, ag, ag) : undefined) as
    { title: string; agency: Agency } | undefined;
  if (code && !p) return no("Proyek tidak ditemukan atau tidak bisa diakses pengguna ini.");
  const bound = chatAgency(conn, chat);
  const div = p?.agency ?? bound ?? (line(raw.divisi, 3).toUpperCase() || ag || "");
  if (!isKey(AGENCIES, div) || !canSee(u, div)) return no("Isi divisi kop surat: NRT (Studio Narta) atau WPB (WP Build). Tanyakan ke pengguna bila belum jelas.");
  if (bound && bound !== div) return no(OTHER_DIVISION);
  const c = checkPdf(raw, today);
  if (!c.ok) return c;
  c.spec.project = p?.title ?? null;
  const title = `${c.spec.title}${c.spec.to ? ` - ${c.spec.to}` : ""}`.slice(0, 160);
  const id = Number(conn.prepare("INSERT INTO assistant_docs (chat_id, message_id, agency, title, spec, created_by) VALUES (?, ?, ?, ?, ?, ?)")
    .run(chat.chatId, chat.messageId, div, title, JSON.stringify(c.spec), u.id).lastInsertRowid);
  return { ok: true, id, title };
}

/** Kartu ke PDF invoice yang sudah ada. */
export function attachInvoicePdf(conn: DB, u: PdfUser, chat: PdfChat, nomor: unknown): { ok: true; title: string } | Fail {
  if (full(conn, chat)) return no(`Maksimal ${MAX_PDF_PER_TURN} PDF per pertanyaan.`);
  const code = line(nomor, 30).toUpperCase();
  const hits = listInvoices(conn, u.agency === "ALL" ? null : u.agency, 2000).filter((r) => r.code.toUpperCase() === code || r.no.toUpperCase() === code);
  if (!hits.length) return no("Invoice tidak ditemukan atau tidak bisa diakses pengguna ini. Cari nomornya dengan daftar_invoice.");
  if (hits.length > 1) return no(`Nomor itu ada di dua divisi: ${hits.map((h) => h.code).join(", ")}. Tanyakan yang mana.`);
  const inv = hits[0];
  const bound = chatAgency(conn, chat);
  if (bound && bound !== inv.agency) return no(OTHER_DIVISION);
  const title = `${inv.code} - ${inv.billed_to}`;
  conn.prepare("INSERT INTO assistant_docs (chat_id, message_id, agency, title, invoice_id, created_by) VALUES (?, ?, ?, ?, ?, ?)")
    .run(chat.chatId, chat.messageId, inv.agency, title, inv.id, u.id);
  return { ok: true, title };
}

/** Kartu ke PDF laporan klien (lib/clientReport.ts). Pemanggil sudah memastikan laporannya boleh dilihat. */
export function attachReportPdf(conn: DB, u: PdfUser, chat: PdfChat, reportId: number, title: string, agency: Agency): { ok: true } | Fail {
  if (full(conn, chat)) return no(`Maksimal ${MAX_PDF_PER_TURN} PDF per pertanyaan.`);
  const bound = chatAgency(conn, chat);
  if (bound && bound !== agency) return no(OTHER_DIVISION);
  conn.prepare("INSERT INTO assistant_docs (chat_id, message_id, agency, title, spec, report_id, created_by) VALUES (?, ?, ?, ?, '{}', ?, ?)")
    .run(chat.chatId, chat.messageId, agency, title, reportId, u.id);
  return { ok: true };
}

export type PdfRow = { id: number; chat_id: number; message_id: number; agency: Agency; title: string; invoice_id: number | null; report_id: number | null };

/** PDF di satu percakapan (pemanggil sudah memastikan percakapan boleh dilihat). */
export function chatPdfs(conn: DB, chatId: number): PdfRow[] {
  return conn.prepare("SELECT id, chat_id, message_id, agency, title, invoice_id, report_id FROM assistant_docs WHERE chat_id=? ORDER BY id").all(chatId) as PdfRow[];
}
export const pdfHref = (d: PdfRow) => (d.invoice_id ? `/invoice/${d.invoice_id}/pdf` : d.report_id ? `/laporan/${d.report_id}/pdf` : `/asisten/pdf/${d.id}`);

/** Satu dokumen, atau null bila tidak ada, bukan divisinya, atau percakapannya tidak boleh dilihat (tidak dibedakan). */
export function getPdf(conn: DB, u: PdfUser, id: number): { agency: Agency; title: string; spec: PdfSpec } | null {
  const r = conn.prepare("SELECT chat_id, agency, title, spec FROM assistant_docs WHERE id=? AND spec IS NOT NULL AND report_id IS NULL").get(id) as
    { chat_id: number; agency: Agency; title: string; spec: string } | undefined;
  if (!r || !canSee(u, r.agency) || !getChat(conn, u, r.chat_id)) return null;
  return { agency: r.agency, title: r.title, spec: JSON.parse(r.spec) as PdfSpec };
}

/** Isi PDF percakapan ini untuk direvisi AI: daftar bila id kosong, isian lengkap bila terisi. */
export function readPdf(conn: DB, chat: PdfChat, id: unknown): { ok: true; text: string } | Fail {
  const rows = chatPdfs(conn, chat.chatId);
  if (id === undefined || id === null) return { ok: true, text: rows.length ? rows.map((r) => `- id ${r.id}: ${r.title}${r.invoice_id ? " (invoice)" : r.report_id ? " (laporan klien)" : ""}`).join("\n") : "Belum ada PDF di percakapan ini." };
  const r = rows.find((x) => x.id === id);
  if (!r) return no("PDF itu tidak ada di percakapan ini.");
  if (r.invoice_id) {
    const inv = getInvoice(conn, r.invoice_id);
    return { ok: true, text: `Ini PDF invoice ${inv?.code ?? ""}. Isinya diubah di menu Invoice, bukan lewat buat_pdf.` };
  }
  if (r.report_id) return { ok: true, text: `Ini PDF "${r.title}". Teksnya diubah di halaman proyek, bagian Laporan klien; untuk menyusun ulang drafnya pakai siapkan_draf jenis laporan.` };
  const s = JSON.parse(conn.prepare("SELECT spec FROM assistant_docs WHERE id=?").pluck().get(r.id) as string) as PdfSpec;
  // Dikembalikan dalam bentuk isian buat_pdf supaya bisa dipakai ulang apa adanya.
  return {
    ok: true,
    text: JSON.stringify({
      divisi: r.agency, bahasa: s.lang, judul: s.title, nomor: s.no ?? undefined, tanggal: s.date, kepada: s.to ?? undefined, perihal: s.subject ?? undefined,
      isi: s.blocks.map((b) => (b.t === "daftar" ? { tipe: b.t, butir: b.items, bernomor: b.numbered } : b.t === "tabel" ? { tipe: b.t, kolom: b.head, baris: b.rows } : { tipe: b.t, teks: b.text })),
      biaya: s.costs.map((c) => ({ uraian: c.description, jumlah: c.qty_milli / 1000, satuan: c.unit ?? undefined, harga: c.unit_price })),
      diskon: s.discount || undefined, pajak_persen: s.tax_bp ? s.tax_bp / 100 : undefined, catatan: s.note ?? undefined, rekening: s.bank,
      tanda_tangan: s.signs?.map((x) => ({ sebagai: x.role, nama: x.name })),
    }),
  };
}
