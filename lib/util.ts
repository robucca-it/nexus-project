// Tim di Malang & Jakarta: semua "hari ini" dihitung dalam WIB.
export function todayWIB(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(now);
}

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** "HH:MM" 24 jam. */
export const isClock = (s: string): boolean => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

/** Jam yang sedang diketik: "1830" dan "18.30" menjadi "18:30", "930" menjadi "09:30". */
export function typeClock(v: string): string {
  const [, h, rest] = /^\D*(\d{0,2})(.*)$/.exec(v)!;
  const digits = (h.length === 1 && /^\D/.test(rest)) || /^[3-9]/.test(h) ? `0${h}${rest}` : h + rest;
  const d = digits.replace(/\D/g, "").slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
}

/** Lengkapi jam yang belum selesai diketik: "9" menjadi "09:00", "18:3" menjadi "18:30". */
export function finishClock(v: string): string {
  const d = typeClock(v).replace(":", "");
  return d && `${d.slice(0, 2).padStart(2, "0")}:${d.slice(2).padEnd(2, "0")}`;
}

/** Tanggal ke-`day` dalam bulan "YYYY-MM", dijepit ke hari terakhir bulan itu. */
export function dateInMonth(month: string, day: number): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const d = Math.min(Math.max(1, Math.trunc(day)), last);
  return `${month}-${String(d).padStart(2, "0")}`;
}

export function str(fd: FormData, key: string, max = 5000): string | null {
  const v = fd.get(key);
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t.slice(0, max) : null;
}

export function intOrNull(fd: FormData, key: string): number | null {
  const v = str(fd, key, 20);
  if (v == null) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

const ID_DATE = { day: "numeric", month: "short", timeZone: "UTC" } as const;

/** "2026-12-05" -> "5 Des" (tahun ditambahkan jika `year`; `loc` mengikuti bahasa antarmuka). Nilai kosong -> "-". */
export function fmtDate(iso: string | null | undefined, year = false, loc = "id-ID"): string {
  if (!iso || !isIsoDate(iso.slice(0, 10))) return "-";
  return new Date(`${iso.slice(0, 10)}T00:00:00Z`).toLocaleDateString(loc, year ? { ...ID_DATE, year: "numeric" } : ID_DATE);
}

/** 1536 -> "1,5 KB". Satuan biner (1 KB = 1024 B), desimal mengikuti `loc`. */
export function fmtBytes(n: number, loc = "id-ID"): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = Math.max(0, n), i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toLocaleString(loc, { maximumFractionDigits: i === 0 || v >= 100 ? 0 : 1 })} ${units[i]}`;
}
