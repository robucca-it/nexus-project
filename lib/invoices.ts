// Invoice untuk klien, per divisi (WP Build, Studio Narta). Tidak bergantung pada Next.js.
// Aturan dasar sama dengan anggaran: angka hanya dari manusia; jumlah per baris, subtotal, pajak,
// dan sisa tagihan dihitung di sini setiap kali ditampilkan dan tidak pernah disimpan.
// Profil (rekening, kontak, penanda tangan) disimpan di tabel invoice_profiles, bukan di kode: repo ini publik
// dan isinya data pribadi. Satu divisi boleh punya banyak; tiap invoice menyimpan profil yang dipakainya.
import type { DB } from "./db.ts";
import type { Agency } from "./config.ts";
import { lineTotal, parsePrice, parseQty, MAX_LINE_TOTAL } from "./budget.ts";
import { isTokenShape, newReviewToken } from "./content.ts";
import { isIsoDate } from "./util.ts";
import { m, plural } from "./i18n.ts";

export const INVOICE_STATUSES = { draf: m("Draf", "Draft"), terkirim: m("Terkirim", "Sent"), lunas: m("Lunas", "Paid"), batal: m("Batal", "Void") } as const;
export type InvoiceStatus = keyof typeof INVOICE_STATUSES;
export const isInvoiceStatus = (s: unknown): s is InvoiceStatus => typeof s === "string" && Object.prototype.hasOwnProperty.call(INVOICE_STATUSES, s);

export const MAX_INVOICE_ITEMS = 100;
export const MAX_INVOICE_PHOTOS = 12;
export const INVOICE_LINK_DAYS = 60;

/** INV-0025-2026: nomor yang tercetak di invoice (seperti contoh WP Build). */
export function invoiceNo(seq: number, year: number): string {
  return `INV-${String(seq).padStart(4, "0")}-${year}`;
}
/** WPB-INV-0025-2026: nama berkas PDF dan penanda di daftar (nomor sama bisa ada di dua divisi). */
export function invoiceCode(agency: string, seq: number, year: number): string {
  return `${agency}-${invoiceNo(seq, year)}`;
}

export function nextInvoiceSeq(conn: DB, agency: Agency, year: number): number {
  const max = conn.prepare("SELECT MAX(seq) FROM invoices WHERE agency=? AND year=?").pluck().get(agency, year) as number | null;
  return Math.min((max ?? 0) + 1, 9999);
}

// ---------- Profil divisi ----------

export type InvoiceProfile = {
  bank: string; account_no: string; account_name: string; phone: string; email: string; address: string; signer: string;
};
const PROFILE_FIELDS: (keyof InvoiceProfile)[] = ["bank", "account_no", "account_name", "phone", "email", "address", "signer"];
const EMPTY_PROFILE: InvoiceProfile = { bank: "", account_no: "", account_name: "", phone: "", email: "", address: "", signer: "" };
export const MAX_INVOICE_PROFILES = 20;

/** Satu rekening & kontak. `used` = jumlah invoice yang memakainya. */
export type SavedProfile = InvoiceProfile & { id: number; agency: Agency; is_main: 0 | 1; used: number };

/** "BCA · 123 · Dio": nama profil di daftar dan pilihan form. */
export const profileLabel = (p: InvoiceProfile) => [p.bank, p.account_no, p.account_name].filter(Boolean).join(" · ") || p.email || p.phone || p.signer;

/** Semua profil satu divisi, yang utama di atas. */
export function listProfiles(conn: DB, agency: Agency): SavedProfile[] {
  return conn.prepare(`SELECT p.id, p.agency, p.is_main, ${PROFILE_FIELDS.map((f) => `p.${f}`).join(", ")},
    (SELECT COUNT(*) FROM invoices i WHERE i.profile_id=p.id) AS used
    FROM invoice_profiles p WHERE p.agency=? ORDER BY p.is_main DESC, p.id`).all(agency) as SavedProfile[];
}

/** Profil yang dicetak: `id` milik divisi itu, selain itu profil utama, atau kosong bila divisinya belum punya. */
export function getProfile(conn: DB, agency: Agency, id: number | null = null): InvoiceProfile {
  const row = conn.prepare(`SELECT ${PROFILE_FIELDS.join(", ")} FROM invoice_profiles WHERE agency=? AND (id=? OR is_main=1) ORDER BY id=? DESC LIMIT 1`)
    .get(agency, id, id) as InvoiceProfile | undefined;
  return row ?? { ...EMPTY_PROFILE };
}

const profileMissing = () => m("Rekening tidak ditemukan.", "Bank details not found.");

/** Tambah (`id` null) atau ubah satu profil. Profil pertama sebuah divisi otomatis menjadi yang utama. */
export function saveProfile(conn: DB, agency: Agency, id: number | null, input: Partial<Record<keyof InvoiceProfile, string | null>>, userId: number): Result {
  const v = { ...EMPTY_PROFILE };
  for (const f of PROFILE_FIELDS) v[f] = (input[f] ?? "").trim().slice(0, f === "address" ? 300 : 120);
  if (!profileReady(v)) return { ok: false, error: m("Bank, nomor rekening, dan nama pemilik rekening wajib diisi.", "Bank, account number, and account holder are required.") };
  const values = PROFILE_FIELDS.map((f) => v[f]);
  return conn.transaction((): Result => {
    if (id !== null) {
      const n = conn.prepare(`UPDATE invoice_profiles SET ${PROFILE_FIELDS.map((f) => `${f}=?`).join(", ")}, updated_by=?, updated_at=datetime('now') WHERE id=? AND agency=?`)
        .run(...values, userId, id, agency).changes;
      return n === 1 ? { ok: true, id } : { ok: false, error: profileMissing() };
    }
    const count = conn.prepare("SELECT COUNT(*) FROM invoice_profiles WHERE agency=?").pluck().get(agency) as number;
    if (count >= MAX_INVOICE_PROFILES) return { ok: false, error: m(`Maksimal ${MAX_INVOICE_PROFILES} rekening per divisi.`, `Up to ${MAX_INVOICE_PROFILES} bank accounts per division.`) };
    const added = Number(conn.prepare(`INSERT INTO invoice_profiles (agency, is_main, ${PROFILE_FIELDS.join(", ")}, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(agency, count === 0 ? 1 : 0, ...values, userId).lastInsertRowid);
    // Invoice yang dibuat sebelum divisinya punya rekening ikut profil pertama ini.
    if (count === 0) conn.prepare("UPDATE invoices SET profile_id=? WHERE agency=? AND profile_id IS NULL").run(added, agency);
    return { ok: true, id: added };
  }).immediate();
}

/** Jadikan profil utama. Invoice yang sudah ada tetap memakai rekeningnya masing-masing. */
export function setMainProfile(conn: DB, agency: Agency, id: number): boolean {
  return conn.transaction(() => {
    if (!profileIn(conn, agency, id)) return false;
    conn.prepare("UPDATE invoice_profiles SET is_main=0 WHERE agency=? AND is_main=1").run(agency);
    conn.prepare("UPDATE invoice_profiles SET is_main=1 WHERE id=?").run(id);
    return true;
  }).immediate();
}

/** Yang dipakai invoice tidak bisa dihapus (rekening di invoice itu akan berubah diam-diam); yang utama harus digantikan dulu. */
export function deleteProfile(conn: DB, agency: Agency, id: number): { ok: true } | { ok: false; error: string } {
  return conn.transaction((): { ok: true } | { ok: false; error: string } => {
    const all = listProfiles(conn, agency);
    const p = all.find((x) => x.id === id);
    if (!p) return { ok: false, error: profileMissing() };
    if (p.used) return { ok: false, error: m(`Rekening ini digunakan di ${p.used} invoice sehingga tidak dapat dihapus.`, `These bank details are used on ${plural(p.used, "invoice")} and cannot be deleted.`) };
    if (p.is_main && all.length > 1) return { ok: false, error: m("Jadikan rekening lain sebagai utama terlebih dahulu.", "Set another account as the default first.") };
    conn.prepare("DELETE FROM invoice_profiles WHERE id=?").run(id);
    return { ok: true };
  }).immediate();
}

function profileIn(conn: DB, agency: Agency, id: number): boolean {
  return conn.prepare("SELECT 1 FROM invoice_profiles WHERE id=? AND agency=?").get(id, agency) !== undefined;
}

/** Profil untuk disimpan di invoice: pilihan pengguna, atau `fallback`, atau yang utama. undefined = bukan milik divisi ini. */
function resolveProfile(conn: DB, agency: Agency, wanted: number | null | undefined, fallback: number | null): number | null | undefined {
  if (wanted) return profileIn(conn, agency, wanted) ? wanted : undefined;
  return fallback ?? (conn.prepare("SELECT id FROM invoice_profiles WHERE agency=? AND is_main=1").pluck().get(agency) as number | undefined) ?? null;
}

/** Info pembayaran cukup untuk dicetak? (bank, nomor rekening, nama pemilik). */
export const profileReady = (p: InvoiceProfile) => !!(p.bank && p.account_no && p.account_name);

/** Yang boleh mengubah profil divisi: admin divisi itu atau super admin. */
export function mayEditProfile(u: { role: string; agency: string }, agency: Agency): boolean {
  return u.role === "admin" && (u.agency === "ALL" || u.agency === agency);
}

// ---------- Hitungan ----------

export type InvoiceItem = { id: number; description: string; unit: string | null; qty_milli: number; unit_price: number; total: number };
export type Totals = { subtotal: number; discount: number; taxable: number; tax: number; total: number; paid: number; due: number };

/** Pajak dibulatkan ke Rupiah terdekat dari (subtotal - diskon) x tarif. tax_bp = persen x 100 (11% = 1100). */
export function computeTotals(items: { qty_milli: number; unit_price: number }[], discount: number, taxBp: number, paid: number): Totals {
  const subtotal = items.reduce((s, i) => s + (lineTotal(i.qty_milli, i.unit_price) ?? 0), 0);
  const taxable = Math.max(0, subtotal - discount);
  const tax = Number((BigInt(taxable) * BigInt(taxBp) + 5000n) / 10000n);
  const total = taxable + tax;
  return { subtotal, discount, taxable, tax, total, paid, due: total - paid };
}

/** "11" / "11.5" / "0" -> basis poin. Kosong = 0. */
export function parseTaxPct(s: string | null | undefined): { ok: true; value: number } | { ok: false } {
  const t = s?.trim().replace(",", ".") ?? "";
  if (!t) return { ok: true, value: 0 };
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return { ok: false };
  const v = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return v <= 10000 ? { ok: true, value: v } : { ok: false };
}
export const taxPctInput = (bp: number) => (bp === 0 ? "" : String(bp / 100));

// ---------- Baca ----------

export type Invoice = {
  id: number; agency: Agency; year: number; seq: number; no: string; code: string;
  project_id: number | null; project_title: string | null; project_code: string | null; profile_id: number | null;
  billed_to: string; subject: string; issue_date: string; due_date: string | null; note: string | null;
  discount: number; tax_bp: number; paid: number; status: InvoiceStatus;
  share_token: string | null; share_expires_at: string | null;
  items: InvoiceItem[]; totals: Totals; photos: number[];
};

type Row = Omit<Invoice, "no" | "code" | "items" | "totals" | "photos">;
const ROW_SQL = `SELECT i.id, i.agency, i.year, i.seq, i.project_id, i.profile_id, p.title AS project_title, p.code AS project_code,
  i.billed_to, i.subject, i.issue_date, i.due_date, i.note, i.discount, i.tax_bp, i.paid, i.status, i.share_token, i.share_expires_at
  FROM invoices i LEFT JOIN projects p ON p.id=i.project_id`;

function hydrate(conn: DB, r: Row): Invoice {
  const items = (conn.prepare("SELECT id, description, unit, qty_milli, unit_price FROM invoice_items WHERE invoice_id=? ORDER BY position, id").all(r.id) as Omit<InvoiceItem, "total">[])
    .map((i) => ({ ...i, total: lineTotal(i.qty_milli, i.unit_price) ?? 0 }));
  // Hanya foto yang berkasnya masih milik proyek invoice ini dan sudah selesai diunggah.
  const photos = r.project_id === null ? [] : conn
    .prepare(`SELECT ph.file_id FROM invoice_photos ph JOIN files f ON f.id=ph.file_id
      WHERE ph.invoice_id=? AND f.project_id=? AND f.status='ready' AND f.mime LIKE 'image/%' ORDER BY ph.position`)
    .pluck().all(r.id, r.project_id) as number[];
  return { ...r, no: invoiceNo(r.seq, r.year), code: invoiceCode(r.agency, r.seq, r.year), items, totals: computeTotals(items, r.discount, r.tax_bp, r.paid), photos };
}

export function getInvoice(conn: DB, id: number): Invoice | null {
  const r = conn.prepare(`${ROW_SQL} WHERE i.id=?`).get(id) as Row | undefined;
  return r ? hydrate(conn, r) : null;
}

export type InvoiceListRow = { id: number; agency: Agency; code: string; no: string; billed_to: string; subject: string; issue_date: string; due_date: string | null; status: InvoiceStatus; total: number; due: number; project_title: string | null };

/** Daftar invoice; `agency` null = semua divisi (pemanggil sudah membatasi lewat scopeOf). */
export function listInvoices(conn: DB, agency: Agency | null, limit = 300): InvoiceListRow[] {
  const rows = conn.prepare(`${ROW_SQL} WHERE (? IS NULL OR i.agency=?) ORDER BY i.year DESC, i.seq DESC, i.id DESC LIMIT ?`).all(agency, agency, limit) as Row[];
  if (rows.length === 0) return [];
  const items = conn
    .prepare(`SELECT invoice_id, qty_milli, unit_price FROM invoice_items WHERE invoice_id IN (SELECT value FROM json_each(?))`)
    .all(JSON.stringify(rows.map((r) => r.id))) as { invoice_id: number; qty_milli: number; unit_price: number }[];
  const by = new Map<number, typeof items>();
  for (const it of items) by.set(it.invoice_id, [...(by.get(it.invoice_id) ?? []), it]);
  return rows.map((r) => {
    const t = computeTotals(by.get(r.id) ?? [], r.discount, r.tax_bp, r.paid);
    return { id: r.id, agency: r.agency, code: invoiceCode(r.agency, r.seq, r.year), no: invoiceNo(r.seq, r.year), billed_to: r.billed_to, subject: r.subject, issue_date: r.issue_date, due_date: r.due_date, status: r.status, total: t.total, due: t.due, project_title: r.project_title };
  });
}

// ---------- Simpan ----------

export type ItemInput = { description: string | null; unit: string | null; qty: string | null; price: string | null };
export type InvoiceInput = {
  agency: Agency; seq: string | null; projectId: number | null; billedTo: string | null; subject: string | null;
  issueDate: string | null; dueDate: string | null; note: string | null;
  discount: string | null; taxPct: string | null; paid: string | null; items: ItemInput[];
  /** Rekening & kontak yang dicetak. Kosong = tetap (ubah) atau profil utama divisi (baru). */
  profileId?: number | null;
};
type Result = { ok: true; id: number } | { ok: false; error: string };

const clean = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

type Parsed = { seq: number; year: number; billedTo: string; subject: string; issue: string; due: string | null; note: string | null; discount: number; taxBp: number; paid: number; items: { description: string; unit: string | null; qty: number; price: number }[] };

function parseInput(conn: DB, input: InvoiceInput): { ok: true; v: Parsed } | { ok: false; error: string } {
  const billedTo = clean(input.billedTo, 200);
  if (!billedTo) return { ok: false, error: m("Nama klien yang ditagih wajib diisi.", "The billed client's name is required.") };
  const issue = input.issueDate?.trim() ?? "";
  if (!isIsoDate(issue)) return { ok: false, error: m("Tanggal invoice tidak valid.", "Invalid invoice date.") };
  const due = input.dueDate?.trim() || null;
  if (due && (!isIsoDate(due) || due < issue)) return { ok: false, error: m("Jatuh tempo harus setelah tanggal invoice.", "The due date must be after the invoice date.") };
  const year = Number(issue.slice(0, 4));
  const seqRaw = input.seq?.trim() ?? "";
  const seq = seqRaw === "" ? nextInvoiceSeq(conn, input.agency, year) : /^\d{1,4}$/.test(seqRaw) ? Number(seqRaw) : NaN;
  if (!Number.isInteger(seq) || seq < 1 || seq > 9999) return { ok: false, error: m("Nomor invoice harus berupa angka 1 sampai 9999.", "The invoice number must be between 1 and 9999.") };

  const items: Parsed["items"] = [];
  for (const [n, it] of input.items.entries()) {
    const description = clean(it.description, 300);
    const blank = !description && !it.qty?.trim() && !it.price?.trim() && !it.unit?.trim();
    if (blank) continue;
    const label = m(`Baris ${n + 1}`, `Line ${n + 1}`);
    if (!description) return { ok: false, error: m(`${label}: uraian wajib diisi.`, `${label}: a description is required.`) };
    const q = parseQty(it.qty);
    if (!q.ok || q.value === null || q.value === 0) return { ok: false, error: m(`${label}: jumlah harus lebih dari 0 (maksimal 3 desimal).`, `${label}: quantity must be greater than 0 (up to 3 decimals).`) };
    const p = parsePrice(it.price);
    if (!p.ok || p.value === null) return { ok: false, error: m(`${label}: harga harus berupa Rupiah bulat tanpa titik atau koma.`, `${label}: price must be a whole Rupiah amount without separators.`) };
    if ((lineTotal(q.value, p.value) ?? 0) > MAX_LINE_TOTAL) return { ok: false, error: m(`${label}: nilai melebihi batas.`, `${label}: the amount exceeds the limit.`) };
    items.push({ description, unit: clean(it.unit, 30) || null, qty: q.value, price: p.value });
  }
  if (items.length === 0) return { ok: false, error: m("Tambahkan minimal satu baris tagihan.", "Add at least one line item.") };
  if (items.length > MAX_INVOICE_ITEMS) return { ok: false, error: m(`Maksimal ${MAX_INVOICE_ITEMS} baris.`, `Up to ${MAX_INVOICE_ITEMS} lines.`) };

  const d = parsePrice(input.discount), pd = parsePrice(input.paid), tx = parseTaxPct(input.taxPct);
  if (!d.ok) return { ok: false, error: m("Diskon harus berupa Rupiah bulat tanpa titik atau koma.", "The discount must be a whole Rupiah amount without separators.") };
  if (!pd.ok) return { ok: false, error: m("Jumlah yang sudah dibayar harus berupa Rupiah bulat tanpa titik atau koma.", "The amount paid must be a whole Rupiah amount without separators.") };
  if (!tx.ok) return { ok: false, error: m("Pajak harus berupa persentase 0 sampai 100, misalnya 11.", "Tax must be a percentage from 0 to 100, for example 11.") };
  const t = computeTotals(items.map((i) => ({ qty_milli: i.qty, unit_price: i.price })), d.value ?? 0, tx.value, pd.value ?? 0);
  if ((d.value ?? 0) > t.subtotal) return { ok: false, error: m("Diskon melebihi subtotal.", "The discount exceeds the subtotal.") };
  if (t.paid > t.total) return { ok: false, error: m("Jumlah yang sudah dibayar melebihi total.", "The amount paid exceeds the total.") };

  return { ok: true, v: { seq, year, billedTo, subject: clean(input.subject, 200), issue, due, note: input.note?.trim().slice(0, 1000) || null, discount: d.value ?? 0, taxBp: tx.value, paid: pd.value ?? 0, items } };
}

/** Proyek boleh ditautkan hanya bila milik divisi invoice yang sama. */
function projectOk(conn: DB, projectId: number | null, agency: Agency): boolean {
  if (projectId === null) return true;
  return conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(projectId) === agency;
}

function isUniqueClash(e: unknown): boolean {
  return e instanceof Error && "code" in e && (e as { code: string }).code === "SQLITE_CONSTRAINT_UNIQUE";
}

function writeItems(conn: DB, id: number, items: Parsed["items"]) {
  conn.prepare("DELETE FROM invoice_items WHERE invoice_id=?").run(id);
  const ins = conn.prepare("INSERT INTO invoice_items (invoice_id, position, description, unit, qty_milli, unit_price) VALUES (?, ?, ?, ?, ?, ?)");
  items.forEach((it, n) => ins.run(id, n, it.description, it.unit, it.qty, it.price));
}

export function createInvoice(conn: DB, input: InvoiceInput, userId: number): Result {
  if (!projectOk(conn, input.projectId, input.agency)) return { ok: false, error: m("Proyek tidak ditemukan di divisi ini.", "Project not found in this division.") };
  try {
    return conn.transaction((): Result => {
      const r = parseInput(conn, input);
      if (!r.ok) return r;
      const v = r.v;
      const profile = resolveProfile(conn, input.agency, input.profileId, null);
      if (profile === undefined) return { ok: false, error: profileMissing() };
      const id = Number(conn.prepare(
        `INSERT INTO invoices (agency, year, seq, project_id, billed_to, subject, issue_date, due_date, note, discount, tax_bp, paid, profile_id, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(input.agency, v.year, v.seq, input.projectId, v.billedTo, v.subject, v.issue, v.due, v.note, v.discount, v.taxBp, v.paid, profile, userId).lastInsertRowid);
      writeItems(conn, id, v.items);
      return { ok: true, id };
    }).immediate();
  } catch (e) {
    if (isUniqueClash(e)) return { ok: false, error: m("Nomor invoice tersebut sudah digunakan di divisi ini tahun ini.", "That invoice number is already used in this division this year.") };
    throw e;
  }
}

export function updateInvoice(conn: DB, id: number, input: Omit<InvoiceInput, "agency">): Result {
  const cur = conn.prepare("SELECT agency, project_id, profile_id FROM invoices WHERE id=?").get(id) as { agency: Agency; project_id: number | null; profile_id: number | null } | undefined;
  if (!cur) return { ok: false, error: m("Invoice tidak ditemukan.", "Invoice not found.") };
  if (!projectOk(conn, input.projectId, cur.agency)) return { ok: false, error: m("Proyek tidak ditemukan di divisi ini.", "Project not found in this division.") };
  try {
    return conn.transaction((): Result => {
      const r = parseInput(conn, { ...input, agency: cur.agency });
      if (!r.ok) return r;
      const v = r.v;
      const profile = resolveProfile(conn, cur.agency, input.profileId, cur.profile_id);
      if (profile === undefined) return { ok: false, error: profileMissing() };
      conn.prepare(
        `UPDATE invoices SET year=?, seq=?, project_id=?, billed_to=?, subject=?, issue_date=?, due_date=?, note=?, discount=?, tax_bp=?, paid=?, profile_id=?, updated_at=datetime('now') WHERE id=?`,
      ).run(v.year, v.seq, input.projectId, v.billedTo, v.subject, v.issue, v.due, v.note, v.discount, v.taxBp, v.paid, profile, id);
      writeItems(conn, id, v.items);
      // Ganti proyek = foto dokumentasi proyek lama tidak berlaku lagi.
      if (cur.project_id !== input.projectId) conn.prepare("DELETE FROM invoice_photos WHERE invoice_id=?").run(id);
      return { ok: true, id };
    }).immediate();
  } catch (e) {
    if (isUniqueClash(e)) return { ok: false, error: m("Nomor invoice tersebut sudah digunakan di divisi ini tahun ini.", "That invoice number is already used in this division this year.") };
    throw e;
  }
}

export function setInvoiceStatus(conn: DB, id: number, status: unknown): boolean {
  if (!isInvoiceStatus(status)) return false;
  return conn.prepare("UPDATE invoices SET status=?, updated_at=datetime('now') WHERE id=?").run(status, id).changes === 1;
}

/** Hanya draf yang boleh dihapus: invoice yang sudah dikirim dibatalkan saja supaya nomornya tetap tercatat. */
export function deleteInvoice(conn: DB, id: number): { ok: true } | { ok: false; error: string } {
  const st = conn.prepare("SELECT status FROM invoices WHERE id=?").pluck().get(id) as string | undefined;
  if (!st) return { ok: false, error: m("Invoice tidak ditemukan.", "Invoice not found.") };
  if (st !== "draf") return { ok: false, error: m("Hanya draf yang dapat dihapus. Ubah statusnya menjadi Batal.", "Only drafts can be deleted. Change the status to Void instead.") };
  conn.prepare("DELETE FROM invoices WHERE id=?").run(id);
  return { ok: true };
}

/** Gambar proyek yang bisa dipilih jadi dokumentasi. */
export function photoChoices(conn: DB, projectId: number): { id: number; name: string }[] {
  return conn.prepare("SELECT id, name FROM files WHERE project_id=? AND status='ready' AND mime LIKE 'image/%' ORDER BY id DESC LIMIT 200").all(projectId) as { id: number; name: string }[];
}

/** Ganti daftar foto dokumentasi. Id yang bukan gambar proyek invoice ini diabaikan. */
export function setInvoicePhotos(conn: DB, id: number, fileIds: number[]): { ok: true; n: number } | { ok: false; error: string } {
  const projectId = conn.prepare("SELECT project_id FROM invoices WHERE id=?").pluck().get(id) as number | null | undefined;
  if (projectId === undefined) return { ok: false, error: m("Invoice tidak ditemukan.", "Invoice not found.") };
  if (projectId === null) return { ok: false, error: m("Hubungkan invoice ke proyek terlebih dahulu untuk memilih foto.", "Link the invoice to a project before selecting photos.") };
  const allowed = new Set(photoChoices(conn, projectId).map((f) => f.id));
  const pick = [...new Set(fileIds)].filter((f) => allowed.has(f));
  if (pick.length > MAX_INVOICE_PHOTOS) return { ok: false, error: m(`Maksimal ${MAX_INVOICE_PHOTOS} foto.`, `Up to ${MAX_INVOICE_PHOTOS} photos.`) };
  conn.transaction(() => {
    conn.prepare("DELETE FROM invoice_photos WHERE invoice_id=?").run(id);
    const ins = conn.prepare("INSERT INTO invoice_photos (invoice_id, file_id, position) VALUES (?, ?, ?)");
    pick.forEach((f, n) => ins.run(id, f, n));
  })();
  return { ok: true, n: pick.length };
}

// ---------- Link klien ----------

/** Buat (atau ganti) link klien. Link lama langsung tidak berlaku. */
export function createInvoiceLink(conn: DB, id: number, now = new Date()): string | null {
  const token = newReviewToken();
  const ok = conn.prepare("UPDATE invoices SET share_token=?, share_expires_at=? WHERE id=?")
    .run(token, new Date(now.getTime() + INVOICE_LINK_DAYS * 86_400_000).toISOString(), id).changes === 1;
  return ok ? token : null;
}

export function revokeInvoiceLink(conn: DB, id: number): boolean {
  return conn.prepare("UPDATE invoices SET share_token=NULL, share_expires_at=NULL WHERE id=? AND share_token IS NOT NULL").run(id).changes === 1;
}

export const linkActive = (inv: Pick<Invoice, "share_token" | "share_expires_at">, now = new Date()) =>
  !!inv.share_token && !!inv.share_expires_at && inv.share_expires_at > now.toISOString();

/** Invoice di balik token yang masih berlaku dan bukan draf/batal. Token mati, salah bentuk, dan tidak dikenal dijawab sama. */
export function findSharedInvoice(conn: DB, token: unknown, now = new Date()): Invoice | null {
  if (!isTokenShape(token)) return null;
  const id = conn.prepare("SELECT id FROM invoices WHERE share_token=? AND share_expires_at > ? AND status IN ('terkirim','lunas')").pluck().get(token, now.toISOString()) as number | undefined;
  return id === undefined ? null : getInvoice(conn, id);
}

/** Kunci objek satu foto dokumentasi untuk pemegang token. Hanya foto yang dipilih di invoice itu. */
export function sharedPhotoKey(conn: DB, token: unknown, fileId: number, now = new Date()): string | null {
  const inv = findSharedInvoice(conn, token, now);
  if (!inv || !inv.photos.includes(fileId)) return null;
  return (conn.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(fileId) as string | undefined) ?? null;
}
