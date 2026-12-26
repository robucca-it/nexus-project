// Petty cash per divisi: catatan uang kas kecil untuk pengeluaran mendadak (parkir, bensin, konsumsi,
// beli material kecil) dan pengisian ulang kasnya. Tidak bergantung pada Next.js.
// Angka hanya dari manusia (bukan AI). Saldo dihitung dari semua catatan setiap kali ditampilkan,
// tidak pernah disimpan, jadi tidak bisa melenceng dari isinya.
import { randomBytes } from "node:crypto";
import type { DB } from "./db.ts";
import { AGENCIES, isKey } from "./config.ts";
import { MAX_UNIT_PRICE, parsePrice } from "./budget.ts";
import { isIsoDate, todayWIB } from "./util.ts";
import { m, pick } from "./i18n.ts";

export const PETTY_KINDS = { keluar: m("Pengeluaran", "Expense"), isi: m("Pengisian kas", "Top-up") } as const;
export type PettyKind = keyof typeof PETTY_KINDS;
export const isPettyKind = (s: unknown): s is PettyKind => s === "keluar" || s === "isi";

export const MAX_PETTY_ROWS = 1000;

/** "2026-12" valid? */
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export type PettyEntry = {
  id: number;
  /** Kode divisi kas kecil; namanya lewat divisionNamer(). */
  agency: string; entry_date: string; kind: PettyKind; amount: number; description: string;
  /** Kode kategori; namanya lewat categoryNamer(). */
  category: string | null; project_id: number | null; project_code: string | null; project_title: string | null;
  note: string | null; created_by: number | null; creator: string | null;
};

const ROW_SQL = `SELECT e.id, e.agency, e.entry_date, e.kind, e.amount, e.description, e.category, e.project_id,
  p.code AS project_code, p.title AS project_title, e.note, e.created_by, u.name AS creator
  FROM petty_cash e LEFT JOIN projects p ON p.id=e.project_id LEFT JOIN users u ON u.id=e.created_by`;

export function getPettyEntry(conn: DB, id: number): PettyEntry | null {
  return (conn.prepare(`${ROW_SQL} WHERE e.id=?`).get(id) as PettyEntry | undefined) ?? null;
}

/** Catatan satu bulan, terbaru dulu. `agency` null = semua divisi (pemanggil sudah membatasi lewat scopeOf). */
export function listPetty(conn: DB, agency: string | null, month: string): PettyEntry[] {
  return conn
    .prepare(`${ROW_SQL} WHERE (? IS NULL OR e.agency=?) AND e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date DESC, e.id DESC LIMIT ?`)
    .all(agency, agency, `${month}-01`, `${month}-31`, MAX_PETTY_ROWS) as PettyEntry[];
}

/** Bulan yang bisa dipilih, terbaru dulu: dari bulan ini mundur sampai catatan pertama (paling banyak 60 bulan). */
export function pettyMonths(conn: DB, agency: string | null, thisMonth: string): string[] {
  const { first } = conn.prepare("SELECT substr(MIN(entry_date), 1, 7) AS first FROM petty_cash WHERE (? IS NULL OR agency=?)").get(agency, agency) as { first: string | null };
  const months = [thisMonth];
  while (first && months.length < 60 && months[months.length - 1] > first) {
    const [y, mo] = months[months.length - 1].split("-").map(Number);
    months.push(mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`);
  }
  return months;
}

export type PettySummary = {
  /** Saldo kas sampai akhir bulan ini (isi - keluar, semua catatan sampai bulan itu). */
  balance: number;
  /** Saldo per divisi (untuk tampilan "Semua"). */
  byAgency: { agency: string; balance: number }[];
  out: number; topup: number; count: number;
  byCategory: { category: string; total: number; count: number }[];
};

export function summarize(conn: DB, agency: string | null, month: string): PettySummary {
  const end = `${month}-31`; // tanggal ISO dibandingkan sebagai teks: "2026-02-31" tetap batas atas yang benar
  const bal = conn
    .prepare(`SELECT agency, SUM(CASE kind WHEN 'isi' THEN amount ELSE -amount END) AS balance FROM petty_cash
      WHERE (? IS NULL OR agency=?) AND entry_date<=? GROUP BY agency ORDER BY agency`)
    .all(agency, agency, end) as { agency: string; balance: number }[];
  const m = conn
    .prepare(`SELECT COALESCE(SUM(CASE kind WHEN 'keluar' THEN amount END),0) AS out, COALESCE(SUM(CASE kind WHEN 'isi' THEN amount END),0) AS topup, COUNT(*) AS count
      FROM petty_cash WHERE (? IS NULL OR agency=?) AND entry_date BETWEEN ? AND ?`)
    .get(agency, agency, `${month}-01`, end) as { out: number; topup: number; count: number };
  const byCategory = conn
    .prepare(`SELECT COALESCE(category,'Lainnya') AS category, SUM(amount) AS total, COUNT(*) AS count FROM petty_cash
      WHERE (? IS NULL OR agency=?) AND entry_date BETWEEN ? AND ? AND kind='keluar' GROUP BY 1 ORDER BY total DESC`)
    .all(agency, agency, `${month}-01`, end) as PettySummary["byCategory"];
  return { balance: bal.reduce((s, r) => s + r.balance, 0), byAgency: bal, ...m, byCategory };
}

// ---------- Divisi ----------
// Divisi aplikasi (AGENCIES) selalu punya kas kecil dan tidak bisa diubah dari sini. Divisi tambahan hanya ada
// di kas kecil dan tidak punya anggota, jadi hanya akun "ALL" yang bisa membukanya (canAccess di lib/access.ts).

export type PettyDivision = { code: string; name: string; /** Divisi aplikasi: tidak bisa diubah atau dihapus. */ fixed: boolean };
export const MAX_DIVISION_NAME = 40;
export const MAX_DIVISIONS = 30;

export function listDivisions(conn: DB): PettyDivision[] {
  const rows = conn.prepare("SELECT code, name FROM petty_divisions ORDER BY id").all() as { code: string; name: string }[];
  return rows.map((r) => (isKey(AGENCIES, r.code) ? { code: r.code, name: AGENCIES[r.code], fixed: true } : { ...r, fixed: false }));
}

export function divisionNamer(conn: DB): (code: string) => string {
  const names = new Map(listDivisions(conn).map((d) => [d.code, d.name]));
  return (code) => names.get(code) ?? code;
}

/** Hanya super admin: admin satu divisi tidak bisa membuka divisi yang ditambahkannya sendiri. */
export const mayEditDivisions = (u: { role: string; agency: string }) => u.role === "admin" && u.agency === "ALL";

const DIVISION_LENGTH = m(`Nama divisi wajib diisi, maksimal ${MAX_DIVISION_NAME} karakter.`, `A division name is required, up to ${MAX_DIVISION_NAME} characters.`);
const DIVISION_TAKEN = m("Divisi dengan nama ini sudah ada.", "A division with this name already exists.");
const DIVISION_NOT_FOUND = m("Divisi tidak ditemukan.", "Division not found.");
const sameDivision = (d: PettyDivision, name: string) => d.name.toLowerCase() === name.toLowerCase();

export function addDivision(conn: DB, rawName: string, userId: number): NameResult {
  const name = cleanName(rawName);
  if (!name || name.length > MAX_DIVISION_NAME) return { ok: false, error: DIVISION_LENGTH };
  return conn.transaction((): NameResult => {
    const all = listDivisions(conn);
    if (all.some((d) => sameDivision(d, name))) return { ok: false, error: DIVISION_TAKEN };
    if (all.length >= MAX_DIVISIONS) return { ok: false, error: m(`Maksimal ${MAX_DIVISIONS} divisi.`, `Up to ${MAX_DIVISIONS} divisions.`) };
    const code = `d-${randomBytes(6).toString("hex")}`;
    conn.prepare("INSERT INTO petty_divisions (code, name, updated_by) VALUES (?, ?, ?)").run(code, name, userId);
    return { ok: true, code };
  }).immediate();
}

export function renameDivision(conn: DB, code: string, rawName: string, userId: number): NameResult {
  const name = cleanName(rawName);
  if (!name || name.length > MAX_DIVISION_NAME) return { ok: false, error: DIVISION_LENGTH };
  return conn.transaction((): NameResult => {
    const all = listDivisions(conn);
    if (!all.some((d) => d.code === code && !d.fixed)) return { ok: false, error: DIVISION_NOT_FOUND };
    if (all.some((d) => d.code !== code && sameDivision(d, name))) return { ok: false, error: DIVISION_TAKEN };
    conn.prepare("UPDATE petty_divisions SET name=?, updated_by=?, updated_at=datetime('now') WHERE code=?").run(name, userId, code);
    return { ok: true, code };
  }).immediate();
}

/** Hanya divisi tanpa transaksi, supaya saldo dan riwayat uang tidak pernah kehilangan pemiliknya. */
export function deleteDivision(conn: DB, code: string): NameResult {
  return conn.transaction((): NameResult => {
    if (!listDivisions(conn).some((d) => d.code === code && !d.fixed)) return { ok: false, error: DIVISION_NOT_FOUND };
    if (conn.prepare("SELECT 1 FROM petty_cash WHERE agency=? LIMIT 1").get(code)) return { ok: false, error: m("Divisi yang sudah memiliki transaksi tidak dapat dihapus.", "A division that has transactions cannot be deleted.") };
    conn.prepare("DELETE FROM petty_divisions WHERE code=?").run(code);
    return { ok: true, code };
  }).immediate();
}

// ---------- Kategori ----------
// Satu daftar untuk semua divisi. Transaksi menyimpan `code` yang tetap; nama boleh berganti kapan saja.
// Menghapus hanya mengeluarkan kategori dari pilihan: transaksi lama dan rekapnya tetap utuh.

export type PettyCategory = { code: string; name: string };
type CategoryRow = { code: string; name: string; name_en: string | null; deleted_at: string | null };
export const MAX_CATEGORY_NAME = 40;
export const MAX_CATEGORIES = 50;

const label = (r: Pick<CategoryRow, "name" | "name_en">) => (r.name_en ? m(r.name, r.name_en) : r.name);
const categoryRows = (conn: DB) => conn.prepare("SELECT code, name, name_en, deleted_at FROM petty_categories ORDER BY sort, id").all() as CategoryRow[];
const activeCategory = (conn: DB, code: string) => conn.prepare("SELECT 1 FROM petty_categories WHERE code=? AND deleted_at IS NULL").get(code) !== undefined;

/** Kategori yang bisa dipilih. */
export function listCategories(conn: DB): PettyCategory[] {
  return categoryRows(conn).filter((r) => !r.deleted_at).map((r) => ({ code: r.code, name: label(r) }));
}

/** Nama untuk kode kategori, termasuk yang sudah dihapus dari pilihan. */
export function categoryNamer(conn: DB): (code: string) => string {
  const names = new Map(categoryRows(conn).map((r) => [r.code, label(r)]));
  return (code) => names.get(code) ?? code;
}

const sameName = (r: CategoryRow, name: string) => [r.name, r.name_en].some((n) => n?.toLowerCase() === name.toLowerCase());

/** Kode kategori dari namanya (usulan Sora menyebut nama, bukan kode). */
export function categoryByName(conn: DB, name: string): string | null {
  return categoryRows(conn).find((r) => !r.deleted_at && sameName(r, name))?.code ?? null;
}

/** Daftarnya dipakai kedua divisi dan ganti nama ikut mengubah tampilan transaksi lama: hanya admin. */
export const mayEditCategories = (u: { role: string }) => u.role === "admin";

type NameResult = { ok: true; code: string } | { ok: false; error: string };
// Karakter kontrol dibuang: sebagian dipakai m() sebagai pemisah bahasa.
const cleanName = (v: string) => clean(v.replace(/\p{Cc}/gu, " "), 200);
const NAME_LENGTH = m(`Nama kategori wajib diisi, maksimal ${MAX_CATEGORY_NAME} karakter.`, `A category name is required, up to ${MAX_CATEGORY_NAME} characters.`);
const NAME_TAKEN = m("Kategori dengan nama ini sudah ada.", "A category with this name already exists.");
const NOT_FOUND = m("Kategori tidak ditemukan.", "Category not found.");

/** Tambah kategori. Nama yang pernah dihapus dihidupkan lagi, supaya rekapnya menyatu dengan yang lama. */
export function addCategory(conn: DB, rawName: string, userId: number): NameResult {
  const name = cleanName(rawName);
  if (!name || name.length > MAX_CATEGORY_NAME) return { ok: false, error: NAME_LENGTH };
  return conn.transaction((): NameResult => {
    const rows = categoryRows(conn);
    const active = rows.filter((r) => !r.deleted_at);
    if (active.some((r) => sameName(r, name))) return { ok: false, error: NAME_TAKEN };
    if (active.length >= MAX_CATEGORIES) return { ok: false, error: m(`Maksimal ${MAX_CATEGORIES} kategori.`, `Up to ${MAX_CATEGORIES} categories.`) };
    const old = rows.find((r) => sameName(r, name));
    if (old) {
      conn.prepare("UPDATE petty_categories SET deleted_at=NULL, updated_by=?, updated_at=datetime('now') WHERE code=?").run(userId, old.code);
      return { ok: true, code: old.code };
    }
    const code = `k-${randomBytes(6).toString("hex")}`;
    conn.prepare("INSERT INTO petty_categories (code, name, updated_by) VALUES (?, ?, ?)").run(code, name, userId);
    return { ok: true, code };
  }).immediate();
}

/** Ganti nama; semua transaksi yang memakainya ikut menampilkan nama baru. */
export function renameCategory(conn: DB, code: string, rawName: string, userId: number): NameResult {
  const name = cleanName(rawName);
  if (!name || name.length > MAX_CATEGORY_NAME) return { ok: false, error: NAME_LENGTH };
  return conn.transaction((): NameResult => {
    const active = categoryRows(conn).filter((r) => !r.deleted_at);
    const row = active.find((r) => r.code === code);
    if (!row) return { ok: false, error: NOT_FOUND };
    if (row.name === name) return { ok: true, code };
    if (active.some((r) => r !== row && sameName(r, name))) return { ok: false, error: NAME_TAKEN };
    conn.prepare("UPDATE petty_categories SET name=?, name_en=NULL, updated_by=?, updated_at=datetime('now') WHERE code=?").run(name, userId, code);
    return { ok: true, code };
  }).immediate();
}

export function deleteCategory(conn: DB, code: string, userId: number): NameResult {
  return conn.transaction((): NameResult => {
    const active = categoryRows(conn).filter((r) => !r.deleted_at);
    if (!active.some((r) => r.code === code)) return { ok: false, error: NOT_FOUND };
    if (active.length === 1) return { ok: false, error: m("Minimal satu kategori harus tersisa.", "At least one category must remain.") };
    conn.prepare("UPDATE petty_categories SET deleted_at=datetime('now'), updated_by=?, updated_at=datetime('now') WHERE code=?").run(userId, code);
    return { ok: true, code };
  }).immediate();
}

// ---------- Simpan ----------

export type PettyInput = {
  kind: string | null; date: string | null; amount: string | null; description: string | null;
  category: string | null; projectId: number | null; note: string | null;
};
type Parsed = { kind: PettyKind; date: string; amount: number; description: string; category: string | null; projectId: number | null; note: string | null };

const clean = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

/** `current` = kategori transaksi yang sedang diubah: tetap boleh dipakai walau sudah dihapus dari pilihan. */
function parse(conn: DB, agency: string, input: PettyInput, today: string, current: string | null = null): { ok: true; v: Parsed } | { ok: false; error: string } {
  if (!isPettyKind(input.kind)) return { ok: false, error: m("Pilih jenis transaksi: pengeluaran atau pengisian kas.", "Select a transaction type: expense or top-up.") };
  const date = input.date?.trim() ?? "";
  if (!isIsoDate(date)) return { ok: false, error: m("Tanggal tidak valid.", "Invalid date.") };
  if (date > today) return { ok: false, error: m("Tanggal tidak boleh melewati hari ini.", "The date cannot be in the future.") };
  const a = parsePrice(input.amount);
  if (!a.ok || a.value === null || a.value < 1 || a.value > MAX_UNIT_PRICE) return { ok: false, error: m("Nominal harus berupa Rupiah bulat lebih dari 0, tanpa titik atau koma.", "The amount must be a whole Rupiah value greater than 0, without separators.") };
  const description = clean(input.description, 200);
  if (!description) return { ok: false, error: input.kind === "isi" ? m("Keterangan wajib diisi, misalnya sumber dana.", "A description is required, for example the source of funds.") : m("Keperluan wajib diisi.", "Description is required.") };
  let category: string | null = null;
  if (input.kind === "keluar") {
    if (!input.category || (input.category !== current && !activeCategory(conn, input.category))) return { ok: false, error: m("Pilih kategori.", "Select a category.") };
    category = input.category;
  }
  if (input.projectId !== null) {
    const pa = conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(input.projectId);
    if (pa !== agency) return { ok: false, error: m("Proyek tidak ditemukan di divisi ini.", "Project not found in this division.") };
  }
  return { ok: true, v: { kind: input.kind, date, amount: a.value, description, category, projectId: input.projectId, note: input.note?.trim().slice(0, 500) || null } };
}

type Result = { ok: true; id: number } | { ok: false; error: string };

export function createPetty(conn: DB, agency: string, input: PettyInput, userId: number, today = todayWIB()): Result {
  if (!listDivisions(conn).some((d) => d.code === agency)) return { ok: false, error: DIVISION_NOT_FOUND };
  const p = parse(conn, agency, input, today);
  if (!p.ok) return p;
  const v = p.v;
  const id = conn
    .prepare(`INSERT INTO petty_cash (agency, entry_date, kind, amount, description, category, project_id, note, created_by)
      VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(agency, v.date, v.kind, v.amount, v.description, v.category, v.projectId, v.note, userId).lastInsertRowid;
  return { ok: true, id: Number(id) };
}

export function updatePetty(conn: DB, id: number, input: PettyInput, today = todayWIB()): Result {
  const old = conn.prepare("SELECT agency, category FROM petty_cash WHERE id=?").get(id) as { agency: string; category: string | null } | undefined;
  if (!old) return { ok: false, error: m("Transaksi tidak ditemukan.", "Transaction not found.") };
  const p = parse(conn, old.agency, input, today, old.category);
  if (!p.ok) return p;
  const v = p.v;
  conn
    .prepare(`UPDATE petty_cash SET entry_date=?, kind=?, amount=?, description=?, category=?, project_id=?, note=?, updated_at=datetime('now') WHERE id=?`)
    .run(v.date, v.kind, v.amount, v.description, v.category, v.projectId, v.note, id);
  return { ok: true, id };
}

export function deletePetty(conn: DB, id: number): boolean {
  return conn.prepare("DELETE FROM petty_cash WHERE id=?").run(id).changes > 0;
}

/**
 * Yang boleh mengubah atau menghapus satu catatan: yang mencatatnya, atau admin divisi itu / super admin.
 * Anggota lain divisi hanya bisa melihat (catatan uang jangan diubah diam-diam oleh orang lain).
 */
export function mayEditPetty(u: { id: number; role: string; agency: string }, e: { agency: string; created_by: number | null }): boolean {
  if (u.role === "admin" && (u.agency === "ALL" || u.agency === e.agency)) return true;
  return e.created_by !== null && e.created_by === u.id && (u.agency === "ALL" || u.agency === e.agency);
}

// ---------- Ekspor ----------

/** Satu sel CSV. Sel yang diawali = + - @ diberi petik supaya tidak dijalankan sebagai rumus di Excel. */
function cell(v: string | number | null): string {
  let s = v === null ? "" : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function pettyCsv(rows: PettyEntry[], categoryName: (code: string) => string, divisionName: (code: string) => string): string {
  const head = ["Tanggal", "Divisi", "Jenis", "Kategori", "Keperluan", "Proyek", "Masuk", "Keluar", "Catatan", "Dicatat oleh"];
  const lines = [...rows].reverse().map((r) => [
    r.entry_date, divisionName(r.agency), pick(PETTY_KINDS[r.kind], "id"), r.category && pick(categoryName(r.category), "id"), r.description, r.project_title,
    r.kind === "isi" ? r.amount : null, r.kind === "keluar" ? r.amount : null, r.note, r.creator,
  ].map(cell).join(","));
  return "\uFEFF" + [head.join(","), ...lines].join("\r\n") + "\r\n";
}
