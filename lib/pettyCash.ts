// Petty cash per divisi: catatan uang kas kecil untuk pengeluaran mendadak (parkir, bensin, konsumsi,
// beli material kecil) dan pengisian ulang kasnya. Tidak bergantung pada Next.js.
// Angka hanya dari manusia (bukan AI). Saldo dihitung dari semua catatan setiap kali ditampilkan,
// tidak pernah disimpan, jadi tidak bisa melenceng dari isinya.
import type { DB } from "./db.ts";
import type { Agency } from "./config.ts";
import { MAX_UNIT_PRICE, parsePrice } from "./budget.ts";
import { isIsoDate, todayWIB } from "./util.ts";
import { m, pick } from "./i18n.ts";

export const PETTY_KINDS = { keluar: m("Pengeluaran", "Expense"), isi: m("Pengisian kas", "Top-up") } as const;
export type PettyKind = keyof typeof PETTY_KINDS;
export const isPettyKind = (s: unknown): s is PettyKind => s === "keluar" || s === "isi";

// Kategori pengeluaran. Daftar tetap supaya rekap per kategori rapi; "Lainnya" untuk sisanya.
export const PETTY_CATEGORIES = ["Transport", "Parkir & tol", "Konsumsi", "ATK", "Material", "Ongkir", "Lainnya"] as const;
export type PettyCategory = (typeof PETTY_CATEGORIES)[number];
// Nilai kategori tersimpan di database; yang tampil labelnya.
export const PETTY_CATEGORY_LABELS: Record<PettyCategory, string> = {
  Transport: m("Transportasi", "Transportation"), "Parkir & tol": m("Parkir & tol", "Parking & tolls"), Konsumsi: m("Konsumsi", "Meals"),
  ATK: m("Alat tulis kantor", "Office supplies"), Material: "Material", Ongkir: m("Ongkos kirim", "Shipping"), Lainnya: m("Lainnya", "Other"),
};
const isCategory = (s: unknown): s is PettyCategory => typeof s === "string" && (PETTY_CATEGORIES as readonly string[]).includes(s);

export const MAX_PETTY_ROWS = 1000;

/** "2026-12" valid? */
export const isMonth = (s: unknown): s is string => typeof s === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

export type PettyEntry = {
  id: number; agency: Agency; entry_date: string; kind: PettyKind; amount: number; description: string;
  category: PettyCategory | null; project_id: number | null; project_code: string | null; project_title: string | null;
  note: string | null; created_by: number | null; creator: string | null;
};

const ROW_SQL = `SELECT e.id, e.agency, e.entry_date, e.kind, e.amount, e.description, e.category, e.project_id,
  p.code AS project_code, p.title AS project_title, e.note, e.created_by, u.name AS creator
  FROM petty_cash e LEFT JOIN projects p ON p.id=e.project_id LEFT JOIN users u ON u.id=e.created_by`;

export function getPettyEntry(conn: DB, id: number): PettyEntry | null {
  return (conn.prepare(`${ROW_SQL} WHERE e.id=?`).get(id) as PettyEntry | undefined) ?? null;
}

/** Catatan satu bulan, terbaru dulu. `agency` null = semua divisi (pemanggil sudah membatasi lewat scopeOf). */
export function listPetty(conn: DB, agency: Agency | null, month: string): PettyEntry[] {
  return conn
    .prepare(`${ROW_SQL} WHERE (? IS NULL OR e.agency=?) AND e.entry_date BETWEEN ? AND ? ORDER BY e.entry_date DESC, e.id DESC LIMIT ?`)
    .all(agency, agency, `${month}-01`, `${month}-31`, MAX_PETTY_ROWS) as PettyEntry[];
}

export type PettySummary = {
  /** Saldo kas sampai akhir bulan ini (isi - keluar, semua catatan sampai bulan itu). */
  balance: number;
  /** Saldo per divisi (untuk tampilan "Semua"). */
  byAgency: { agency: Agency; balance: number }[];
  out: number; topup: number; count: number;
  byCategory: { category: string; total: number; count: number }[];
};

export function summarize(conn: DB, agency: Agency | null, month: string): PettySummary {
  const end = `${month}-31`; // tanggal ISO dibandingkan sebagai teks: "2026-02-31" tetap batas atas yang benar
  const bal = conn
    .prepare(`SELECT agency, SUM(CASE kind WHEN 'isi' THEN amount ELSE -amount END) AS balance FROM petty_cash
      WHERE (? IS NULL OR agency=?) AND entry_date<=? GROUP BY agency ORDER BY agency`)
    .all(agency, agency, end) as { agency: Agency; balance: number }[];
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

// ---------- Simpan ----------

export type PettyInput = {
  kind: string | null; date: string | null; amount: string | null; description: string | null;
  category: string | null; projectId: number | null; note: string | null;
};
type Parsed = { kind: PettyKind; date: string; amount: number; description: string; category: PettyCategory | null; projectId: number | null; note: string | null };

const clean = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function parse(conn: DB, agency: Agency, input: PettyInput, today: string): { ok: true; v: Parsed } | { ok: false; error: string } {
  if (!isPettyKind(input.kind)) return { ok: false, error: m("Pilih jenis transaksi: pengeluaran atau pengisian kas.", "Select a transaction type: expense or top-up.") };
  const date = input.date?.trim() ?? "";
  if (!isIsoDate(date)) return { ok: false, error: m("Tanggal tidak valid.", "Invalid date.") };
  if (date > today) return { ok: false, error: m("Tanggal tidak boleh melewati hari ini.", "The date cannot be in the future.") };
  const a = parsePrice(input.amount);
  if (!a.ok || a.value === null || a.value < 1 || a.value > MAX_UNIT_PRICE) return { ok: false, error: m("Nominal harus berupa Rupiah bulat lebih dari 0, tanpa titik atau koma.", "The amount must be a whole Rupiah value greater than 0, without separators.") };
  const description = clean(input.description, 200);
  if (!description) return { ok: false, error: input.kind === "isi" ? m("Keterangan wajib diisi, misalnya sumber dana.", "A description is required, for example the source of funds.") : m("Keperluan wajib diisi.", "Description is required.") };
  let category: PettyCategory | null = null;
  if (input.kind === "keluar") {
    if (!isCategory(input.category)) return { ok: false, error: m("Pilih kategori.", "Select a category.") };
    category = input.category;
  }
  if (input.projectId !== null) {
    const pa = conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(input.projectId);
    if (pa !== agency) return { ok: false, error: m("Proyek tidak ditemukan di divisi ini.", "Project not found in this division.") };
  }
  return { ok: true, v: { kind: input.kind, date, amount: a.value, description, category, projectId: input.projectId, note: input.note?.trim().slice(0, 500) || null } };
}

type Result = { ok: true; id: number } | { ok: false; error: string };

export function createPetty(conn: DB, agency: Agency, input: PettyInput, userId: number, today = todayWIB()): Result {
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
  const agency = conn.prepare("SELECT agency FROM petty_cash WHERE id=?").pluck().get(id) as Agency | undefined;
  if (!agency) return { ok: false, error: m("Transaksi tidak ditemukan.", "Transaction not found.") };
  const p = parse(conn, agency, input, today);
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

export function pettyCsv(rows: PettyEntry[]): string {
  const head = ["Tanggal", "Divisi", "Jenis", "Kategori", "Keperluan", "Proyek", "Masuk", "Keluar", "Catatan", "Dicatat oleh"];
  const lines = [...rows].reverse().map((r) => [
    r.entry_date, r.agency, pick(PETTY_KINDS[r.kind], "id"), r.category, r.description, r.project_code,
    r.kind === "isi" ? r.amount : null, r.kind === "keluar" ? r.amount : null, r.note, r.creator,
  ].map(cell).join(","));
  return "\uFEFF" + [head.join(","), ...lines].join("\r\n") + "\r\n";
}
