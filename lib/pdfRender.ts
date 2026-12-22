// Menggambar PDF A4 di server: invoice (isi sama dengan lib/ui/InvoiceSheet.tsx) dan dokumen Sora
// (lib/pdfDocs.ts) dengan kop surat yang sama. Tanpa browser, jadi ringan untuk Droplet kecil.
// Pemenggalan baris dan halaman dihitung di sini; pdfkit hanya menggambar teks satu baris.
import PDFDocument from "pdfkit";
import type { Agency } from "./config.ts";
import { fmtQty, lineTotal } from "./budget.ts";
import { computeTotals, type Invoice, type InvoiceProfile, type Totals } from "./invoices.ts";
import { pdfText, type PdfSpec } from "./pdfDocs.ts";

const W = 595.28, H = 841.89, MX = 46, TOP = 46, BAND = 34, CW = W - MX * 2, BOTTOM = H - BAND - 20;
const INK = "#1b1d22", MUTED = "#6b7079", LINE = "#e6e7ea";
const THEME = { WPB: { a: "#17405f", a2: "#f26b1f", tint: "#fff4ec" }, NRT: { a: "#1b1b1b", a2: "#c8102e", tint: "#fbf0f1" } } as const;
const REG = "Helvetica", BOLD = "Helvetica-Bold";
const NAME: Record<Agency, string> = { WPB: "WP Build", NRT: "Studio Narta" };

const rp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
const pct = (bp: number, loc: string) => `${(bp / 100).toLocaleString(loc, { maximumFractionDigits: 2 })}%`;
const longDate = (iso: string, loc: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString(loc, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const LABEL = {
  id: { to: "Kepada", date: "Tanggal", due: "Jatuh tempo", no: "Nomor", project: "Proyek", desc: "Uraian", qty: "Jumlah", unit: "Satuan", price: "Harga satuan", amount: "Total", subtotal: "Subtotal", discount: "Diskon", tax: "Pajak", total: "Total", paid: "Dibayar", grand: "Total", note: "Catatan", pay: "Informasi pembayaran", contact: "Kontak", regards: "Hormat kami,", page: "Halaman", nobank: "Rekening belum diisi." },
  en: { to: "To", date: "Date", due: "Due date", no: "Reference no.", project: "Project", desc: "Description", qty: "Qty", unit: "Unit", price: "Unit price", amount: "Amount", subtotal: "Subtotal", discount: "Discount", tax: "Tax", total: "Total", paid: "Paid", grand: "Total", note: "Note", pay: "Payment information", contact: "Contact", regards: "Best regards,", page: "Page", nobank: "Payment details not set." },
} as const;
type Labels = { [K in keyof (typeof LABEL)["id"]]: string };

type TextOpt = { font?: string; size?: number; color?: string; align?: "left" | "center" | "right"; lead?: number; spacing?: number };
type Col = { label: string; w: number; align?: "left" | "center" | "right"; muted?: boolean };

class Sheet {
  y = TOP;
  readonly doc: PDFKit.PDFDocument;
  readonly c: (typeof THEME)[Agency];
  private readonly chunks: Buffer[] = [];
  private readonly agency: Agency;
  private readonly profile: InvoiceProfile;

  constructor(agency: Agency, profile: InvoiceProfile, title: string) {
    this.agency = agency;
    this.profile = profile;
    this.c = THEME[agency];
    this.doc = new PDFDocument({ size: "A4", margin: 0, bufferPages: true, info: { Title: pdfText(title), Author: NAME[agency] } });
    this.doc.on("data", (b: Buffer) => this.chunks.push(b));
    this.stripe();
  }

  private stripe() {
    this.doc.rect(0, 0, W * 0.72, 4.5).fill(this.c.a).rect(W * 0.72, 0, W * 0.28, 4.5).fill(this.c.a2);
  }
  page() {
    this.doc.addPage();
    this.stripe();
    this.y = TOP;
  }
  /** Pindah halaman bila sisa ruang kurang dari h. */
  need(h: number): boolean {
    if (this.y + h <= BOTTOM) return false;
    this.page();
    return true;
  }

  width(s: string, o: TextOpt = {}) {
    return this.doc.font(o.font ?? REG).fontSize(o.size ?? 9.5).widthOfString(s, { characterSpacing: o.spacing ?? 0 });
  }
  /** Penggal teks (sudah lewat pdfText) menjadi baris selebar w. Kata yang lebih panjang dari w dipotong. */
  wrap(text: string, w: number, o: TextOpt = {}): string[] {
    const out: string[] = [];
    for (const par of pdfText(text).split("\n")) {
      let cur = "";
      for (let word of par.split(" ").filter(Boolean)) {
        const next = cur ? `${cur} ${word}` : word;
        if (this.width(next, o) <= w) { cur = next; continue; }
        if (cur) out.push(cur);
        while (this.width(word, o) > w && word.length > 1) {
          let n = word.length - 1;
          while (n > 1 && this.width(word.slice(0, n), o) > w) n--;
          out.push(word.slice(0, n));
          word = word.slice(n);
        }
        cur = word;
      }
      out.push(cur);
    }
    return out;
  }
  private put(s: string, x: number, y: number, w: number, o: TextOpt) {
    if (!s) return;
    const dx = o.align === "right" ? w - this.width(s, o) : o.align === "center" ? (w - this.width(s, o)) / 2 : 0;
    this.doc.font(o.font ?? REG).fontSize(o.size ?? 9.5).fillColor(o.color ?? INK).text(s, x + dx, y, { lineBreak: false, characterSpacing: o.spacing ?? 0 });
  }
  /** Teks satu baris di posisi tetap. */
  at(s: string, x: number, y: number, w: number, o: TextOpt = {}) {
    this.put(pdfText(s), x, y, w, o);
  }
  /** Teks berbaris di posisi tetap; mengembalikan y sesudahnya. Pemanggil sudah memastikan muat. */
  box(text: string, x: number, y: number, w: number, o: TextOpt = {}): number {
    const lead = o.lead ?? (o.size ?? 9.5) * 1.4;
    for (const l of this.wrap(text, w, o)) { this.put(l, x, y, w, o); y += lead; }
    return y;
  }
  /** Teks mengalir di posisi y sekarang, boleh menyambung ke halaman berikutnya. */
  flow(text: string, o: TextOpt & { x?: number; w?: number } = {}) {
    const lead = o.lead ?? (o.size ?? 9.5) * 1.5;
    for (const l of this.wrap(text, o.w ?? CW, o)) { this.need(lead); this.put(l, o.x ?? MX, this.y, o.w ?? CW, o); this.y += lead; }
  }
  small(s: string, x: number, y: number, w = CW, align: TextOpt["align"] = "left", color: string = MUTED) {
    this.at(s.toUpperCase(), x, y, w, { font: BOLD, size: 7.5, spacing: 0.8, color, align });
  }

  wordmark(x: number, y: number, size: number) {
    const d = this.doc;
    const part = (s: string, font: string, color: string, spacing: number) => {
      d.font(font).fontSize(size).fillColor(color).text(s, x, y, { lineBreak: false, characterSpacing: spacing });
      x += d.widthOfString(s, { characterSpacing: spacing });
    };
    if (this.agency === "WPB") {
      part("WP", BOLD, this.c.a2, -size * 0.05);
      x += 1.5;
      part("build.", REG, this.c.a, -size * 0.035);
    } else {
      part("Studio Narta", "Times-Roman", this.c.a, -size * 0.02);
      part(".", "Times-Roman", this.c.a2, 0);
    }
  }

  head(title: string, no: string | null, stamp: { text: string; color: string } | null) {
    this.wordmark(MX, TOP, this.agency === "WPB" ? 33 : 29);
    const w = 270, x = W - MX - w, up = pdfText(title).toUpperCase();
    let size = 28;
    while (size > 15 && this.width(up, { size, spacing: size * 0.16 }) > w) size--;
    const o: TextOpt = { size, spacing: size * 0.16, align: "right", lead: size * 1.2 };
    let y = this.box(up, x, TOP, w, o);
    if (no) { this.at(no, x, y + 2, w, { size: 9.5, color: MUTED, align: "right" }); y += 16; }
    if (stamp) {
      const so: TextOpt = { font: BOLD, size: 9.5, spacing: 1.9, color: stamp.color };
      const sw = this.width(stamp.text, so) + 16;
      this.doc.save().rotate(-4, { origin: [W - MX - sw / 2, y + 14] }).lineWidth(1.4).roundedRect(W - MX - sw, y + 5, sw, 18, 4).stroke(stamp.color);
      this.at(stamp.text, W - MX - sw + 9, y + 10, sw, so);
      this.doc.restore();
      y += 26;
    }
    this.y = Math.max(TOP + 40, y) + 24;
  }

  /** Kotak abu-abu: penerima di kiri, tanggal dan nomor di kanan. */
  meta(l: Labels, to: string | null, subject: string | null, pairs: [string, string][]) {
    const pad = 16, lw = (CW - pad * 2 - 24) * 0.55, rw = CW - pad * 2 - 24 - lw, vw = rw * 0.62;
    const big: TextOpt = { font: BOLD, size: 14, color: this.c.a, lead: 17 };
    const rows = pairs.map(([k, v]) => ({ k, v: this.wrap(v, vw, { font: BOLD, size: 9.5 }) }));
    const left = (to ? 13 + this.wrap(to, lw, big).length * 17 : 0) + (subject ? this.wrap(subject, lw, { size: 10 }).length * 14 + 2 : 0);
    const right = rows.reduce((s, r) => s + r.v.length * 13 + 5, -5);
    const h = Math.max(left, right) + pad * 2;
    this.doc.roundedRect(MX, this.y, CW, h, 7).fill("#f7f7f8");
    let y = this.y + pad;
    if (to) { this.small(l.to, MX + pad, y); y = this.box(to, MX + pad, y + 13, lw, big); }
    if (subject) this.box(subject, MX + pad, y + 2, lw, { size: 10, lead: 14 });
    let ry = this.y + pad;
    const rx = MX + pad + lw + 24;
    for (const r of rows) {
      this.small(r.k, rx, ry + 1.5);
      for (const v of r.v) { this.at(v, rx + rw - vw, ry, vw, { font: BOLD, size: 9.5, align: "right" }); ry += 13; }
      ry += 5;
    }
    this.y += h + 20;
  }

  table(cols: Col[], rows: string[][]) {
    const px = 8, th: TextOpt = { font: BOLD, size: 7.5, spacing: 0.5, color: "#fff", lead: 9.5 }, td: TextOpt = { size: 9.5, lead: 13 };
    const heads = cols.map((c) => this.wrap(c.label.toUpperCase(), c.w - px * 2, th));
    const hh = Math.max(...heads.map((x) => x.length)) * 9.5 + 13;
    const header = () => {
      this.doc.roundedRect(MX, this.y, CW, hh, 5).fill(this.c.a);
      let x = MX;
      cols.forEach((c, i) => {
        heads[i].forEach((s, n) => this.put(s, x + px, this.y + 7.5 + n * 9.5, c.w - px * 2, { ...th, align: c.align }));
        x += c.w;
      });
      this.y += hh;
    };
    const cells = rows.map((r) => r.map((v, i) => this.wrap(v, cols[i].w - px * 2, td)));
    const height = (r: string[][]) => Math.max(...r.map((x) => x.length)) * 13 + 14;
    this.need(hh + height(cells[0]));
    header();
    cells.forEach((r, n) => {
      const h = height(r);
      if (this.need(h)) header();
      if (n % 2) this.doc.rect(MX, this.y, CW, h).fill("#fbfbfc");
      let x = MX;
      cols.forEach((c, i) => {
        r[i].forEach((s, k) => this.put(s, x + px, this.y + 8 + k * 13, c.w - px * 2, { ...td, align: c.align, color: c.muted ? MUTED : INK }));
        x += c.w;
      });
      this.y += h;
      this.doc.moveTo(MX, this.y).lineTo(W - MX, this.y).lineWidth(0.6).stroke(LINE);
    });
  }

  costs(l: Labels, items: { description: string; unit: string | null; qty_milli: number; unit_price: number }[], t: Totals, taxBp: number, grand: string, loc: string) {
    this.table(
      [{ label: "No", w: 32, align: "center", muted: true }, { label: l.desc, w: CW - 32 - 52 - 58 - 92 - 98 }, { label: l.qty, w: 52, align: "center" }, { label: l.unit, w: 58, align: "center" }, { label: l.price, w: 92, align: "right" }, { label: l.amount, w: 98, align: "right" }],
      items.map((i, n) => [String(n + 1), i.description, fmtQty(i.qty_milli), i.unit ?? "", rp(i.unit_price), rp(lineTotal(i.qty_milli, i.unit_price) ?? 0)]),
    );
    const sum: [string, string, boolean?][] = [];
    const extra = t.discount > 0 || taxBp > 0 || t.paid > 0;
    if (extra || grand !== l.total) sum.push([l.subtotal, rp(t.subtotal)]);
    if (t.discount > 0) sum.push([l.discount, `-${rp(t.discount)}`]);
    if (taxBp > 0) sum.push([`${l.tax} ${pct(taxBp, loc)}`, rp(t.tax)]);
    if (extra && grand !== l.total) sum.push([l.total, rp(t.total), true]);
    if (t.paid > 0) sum.push([l.paid, `-${rp(t.paid)}`]);
    const w = 247, x = W - MX - w;
    this.y += 14;
    this.need(sum.length * 17 + 48);
    for (const [k, v, strong] of sum) {
      if (strong) { this.doc.moveTo(x + 9, this.y - 1).lineTo(x + w - 9, this.y - 1).lineWidth(0.6).stroke(LINE); this.y += 4; }
      const o: TextOpt = { font: strong ? BOLD : REG, size: 9.5 };
      this.at(k, x + 9, this.y, w, { ...o, color: strong ? INK : MUTED });
      this.at(v, x, this.y, w - 9, { ...o, align: "right" });
      this.y += 17;
    }
    this.y += 3;
    this.doc.roundedRect(x, this.y, w, 38, 6).fill(this.c.tint).rect(x, this.y, 3, 38).fill(this.c.a2);
    this.small(grand, x + 13, this.y + 15.5, w, "left", this.c.a);
    this.at(rp(t.due), x, this.y + 11, w - 12, { font: BOLD, size: 16, color: this.c.a, align: "right" });
    this.y += 52;
  }

  note(l: Labels, text: string) {
    this.y += 4;
    this.need(30);
    this.small(l.note, MX, this.y);
    this.y += 13;
    this.flow(text, { size: 9.5, lead: 13.5 });
  }

  /** Rekening dan kontak di kiri, tanda tangan di kanan (atau berjajar bila lebih dari satu), menempel ke dasar halaman. */
  foot(l: Labels, o: { bank: boolean; signs: { role: string; name: string }[] }) {
    const p = this.profile;
    const many = o.signs.length > 1;
    const hasBank = !!(p.bank || p.account_no);
    const contact = [p.phone, p.email].filter(Boolean);
    const leftH = (o.bank ? 13 + (hasBank ? 48 : 16) + 10 : 0) + (contact.length ? 13 + contact.length * 13.5 : 0);
    const signH = o.signs.length ? 96 : 0;
    const h = many ? leftH + signH + (leftH ? 20 : 0) : Math.max(leftH, signH);
    if (!h) return;
    this.y += 20;
    this.need(h);
    let y = Math.max(this.y, BOTTOM - h);
    const signTop = many ? y : y + h - signH;
    if (many) y += signH + 20;
    if (o.bank) {
      this.small(l.pay, MX, y);
      y += 13;
      if (hasBank) {
        this.at(p.bank, MX, y, 260, { font: BOLD });
        this.at(p.account_no, MX, y + 13.5, 260, { font: BOLD, size: 12.5, color: this.c.a, spacing: 0.5 });
        this.at(`a.n. ${p.account_name}`, MX, y + 31, 260);
        y += 58;
      } else { this.at(l.nobank, MX, y, 260, { color: "#c8102e" }); y += 26; }
    }
    if (contact.length) {
      this.small(l.contact, MX, y);
      y += 13;
      for (const c of contact) { this.at(c, MX, y, 260); y += 13.5; }
    }
    const sw = 150, gap = many ? (CW - sw * o.signs.length) / (o.signs.length - 1) : 0;
    o.signs.forEach((s, n) => {
      const x = many ? MX + n * (sw + Math.min(gap, CW)) : W - MX - sw;
      this.at(s.role, x, signTop, sw, { align: "center" });
      this.doc.moveTo(x, signTop + 74).lineTo(x + sw, signTop + 74).lineWidth(0.8).stroke(INK);
      this.at(s.name, x, signTop + 80, sw, { font: BOLD, align: "center" });
    });
    this.y = BOTTOM;
  }

  /** Kaki tiap halaman, lalu tutup dokumen. */
  end(pageLabel: string): Promise<Buffer> {
    const { start, count } = this.doc.bufferedPageRange();
    for (let i = start; i < start + count; i++) {
      this.doc.switchToPage(i);
      this.doc.rect(0, H - BAND, W, BAND).fill(this.c.a);
      const y = H - BAND / 2 - 4;
      const o: TextOpt = { size: 8, color: "#d9dfe4" };
      this.at(NAME[this.agency], MX, y, 80, { ...o, font: BOLD, color: "#fff" });
      const pageNo = count > 1 ? `${pageLabel} ${i - start + 1}/${count}` : "";
      const info = this.wrap([this.profile.address.replace(/\s+/g, " "), this.profile.email].filter(Boolean).join(" · "), CW - 90 - (pageNo ? 70 : 0), o);
      this.at(info[0] ?? "", MX + 90, y, CW, o);
      if (pageNo) this.at(pageNo, MX, y, CW, { ...o, align: "right" });
    }
    return new Promise((resolve, reject) => {
      this.doc.on("end", () => resolve(Buffer.concat(this.chunks)));
      this.doc.on("error", reject);
      this.doc.end();
    });
  }
}

/** Foto dokumentasi: JPEG siap pakai, atau null bila fotonya gagal dibaca (kotak kosong di PDF). */
export type PdfPhoto = Buffer | null;

export function invoicePdf(inv: Invoice, profile: InvoiceProfile, photos: PdfPhoto[] = []): Promise<Buffer> {
  // Teks lembar invoice selalu berbahasa Inggris, sama dengan InvoiceSheet.
  const l: Labels = { ...LABEL.en, to: "Billed to", date: "Invoice date" };
  const s = new Sheet(inv.agency, profile, inv.code);
  // Draf sengaja tanpa cap (permintaan pemilik produk): PDF-nya siap dikirim. Status Draf tetap tampil di aplikasi.
  s.head("Invoice", inv.no, inv.status === "lunas" ? { text: "PAID", color: "#1f8a46" } : inv.status === "batal" ? { text: "VOID", color: "#c8102e" } : null);
  s.meta(l, inv.billed_to, inv.subject || null, [[l.date, longDate(inv.issue_date, "en-GB")], ...(inv.due_date ? [[l.due, longDate(inv.due_date, "en-GB")] as [string, string]] : []), [l.no, inv.no]]);
  s.flow("Dear Sir/Madam, please find our invoice for the agreed work and items listed below.", { color: MUTED });
  s.y += 8;
  s.costs(l, inv.items, inv.totals, inv.tax_bp, "Amount due", "en-US");
  if (inv.note) s.note(l, inv.note);
  s.foot(l, { bank: true, signs: [{ role: l.regards, name: profile.signer || NAME[inv.agency] }] });
  if (photos.length) {
    const gap = 9, w = (CW - gap) / 2, h = w * 0.75;
    const open = () => { s.page(); s.wordmark(MX, TOP, 20); s.small(`Documentation · ${inv.no}`, MX, TOP + 8, CW, "right"); s.y = TOP + 42; };
    photos.forEach((p, n) => {
      if (n % 2 === 0) { if (n === 0 || s.y + h > BOTTOM) open(); }
      const x = MX + (n % 2) * (w + gap);
      s.doc.save().roundedRect(x, s.y, w, h, 6).clip();
      if (p) s.doc.image(p, x, s.y, { cover: [w, h], align: "center", valign: "center" });
      else { s.doc.rect(x, s.y, w, h).fill("#f2f2f4"); s.at("Photo unavailable", x, s.y + h / 2 - 5, w, { align: "center", color: MUTED }); }
      s.doc.restore();
      if (n % 2 === 1) s.y += h + gap;
    });
  }
  return s.end(l.page);
}

export function specPdf(agency: Agency, spec: PdfSpec, profile: InvoiceProfile): Promise<Buffer> {
  const l: Labels = LABEL[spec.lang];
  const loc = spec.lang === "en" ? "en-GB" : "id-ID";
  const s = new Sheet(agency, profile, spec.title);
  s.head(spec.title, spec.no, null);
  s.meta(l, spec.to, spec.subject, [[l.date, longDate(spec.date, loc)], ...(spec.no ? [[l.no, spec.no] as [string, string]] : []), ...(spec.project ? [[l.project, spec.project] as [string, string]] : [])]);
  for (const b of spec.blocks) {
    if (b.t === "judul") {
      s.y += 6;
      s.need(48); // judul tidak tertinggal sendirian di dasar halaman
      s.flow(b.text, { font: BOLD, size: 12, color: s.c.a, lead: 16 });
      s.y += 4;
    } else if (b.t === "paragraf") {
      s.flow(b.text, { size: 10, lead: 15 });
      s.y += 8;
    } else if (b.t === "daftar") {
      b.items.forEach((it, n) => {
        s.need(15);
        s.at(b.numbered ? `${n + 1}.` : "•", MX + 4, s.y, 20, { size: 10, color: s.c.a2, font: BOLD });
        s.flow(it, { x: MX + 24, w: CW - 24, size: 10, lead: 15 });
        s.y += 2;
      });
      s.y += 8;
    } else {
      // Lebar kolom mengikuti isi terpanjang, dengan batas bawah supaya kolom pendek tetap terbaca.
      const need = b.head.map((h, i) => Math.min(260, Math.max(52, s.width(pdfText(h).toUpperCase(), { font: BOLD, size: 7.5, spacing: 0.5 }) + 18, ...b.rows.map((r) => s.width(pdfText(r[i])) + 18))));
      const sum = need.reduce((x, y) => x + y, 0);
      s.table(b.head.map((label, i) => ({ label, w: (need[i] / sum) * CW })), b.rows);
      s.y += 14;
    }
  }
  if (spec.costs.length) s.costs(l, spec.costs, computeTotals(spec.costs, spec.discount, spec.tax_bp, 0), spec.tax_bp, l.grand, loc);
  if (spec.note) s.note(l, spec.note);
  s.foot(l, { bank: spec.bank, signs: spec.signs ?? [{ role: l.regards, name: profile.signer || NAME[agency] }] });
  return s.end(l.page);
}
