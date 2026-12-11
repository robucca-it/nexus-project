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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuidOrNull(fd: FormData, key: string): string | null {
  const v = str(fd, key, 36);
  return v && UUID_RE.test(v) ? v : null;
}
