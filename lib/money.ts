// Tampilan biaya dalam Rupiah (permintaan Hans 2026-12-21). Penyedia (Anthropic, Google, Higgsfield)
// menagih dalam USD, jadi angka di database dan pagu tetap disimpan dalam USD; yang diubah hanya
// tampilan dan isian pagu. Kurs diatur super admin di /pemakaian-ai, tidak diambil otomatis.
import { getSetting, setSetting, type DB } from "./db.ts";
import { m } from "./i18n.ts";

/** Kurs bawaan: JISDOR 21 Des 2026 sekitar Rp 18.423 per USD. */
export const DEFAULT_KURS = 18_420;
const KURS_KEY = "kurs_usd_idr";
const MIN_KURS = 1_000;
const MAX_KURS = 100_000;

export function getKurs(conn: DB): number {
  const n = Number(getSetting(conn, KURS_KEY));
  return Number.isFinite(n) && n >= MIN_KURS && n <= MAX_KURS ? n : DEFAULT_KURS;
}

/** Angka Rupiah bulat dari isian ("18.420", "18420", "Rp 18.420"). NaN bila tidak sah. */
export function parseRupiah(raw: unknown): number {
  if (typeof raw !== "string") return NaN;
  const s = raw.trim().replace(/^rp\.?\s*/i, "").replace(/[.\s]/g, "");
  return /^\d{1,12}$/.test(s) ? Number(s) : NaN;
}

export function setKurs(conn: DB, raw: unknown, userId: number): { ok: true } | { ok: false; error: string } {
  const n = parseRupiah(raw);
  if (!Number.isFinite(n) || n < MIN_KURS || n > MAX_KURS) return { ok: false, error: m("Nilai tukar harus berupa angka Rupiah per 1 USD, misalnya 18.420.", "The exchange rate must be in Rupiah per 1 USD, for example 18.420.") };
  setSetting(conn, KURS_KEY, String(n), userId);
  return { ok: true };
}

/** "Rp 24.315" dari jumlah USD. Di bawah Rp 1 tetap ditulis "< Rp 1" supaya biaya kecil tidak tampak nol. */
export function rp(usd: number, kurs: number): string {
  const v = usd * kurs;
  if (v > 0 && v < 1) return "< Rp 1";
  return `Rp ${Math.round(v).toLocaleString("id-ID")}`;
}

/** Isian pagu dalam Rupiah -> USD (string 6 desimal, supaya Rupiah yang diisi tampil kembali sama) untuk setBudget/setMediaBudget yang menyimpan USD. */
export function rupiahToUsdInput(raw: unknown, kurs: number): string | null {
  const n = parseRupiah(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return (n / kurs).toFixed(6);
}
