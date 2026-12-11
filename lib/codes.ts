import type { Agency } from "./config.ts";

// Format kode proyek: NRT-YYYY-NNN / WPB-YYYY-NNN (urut per agency per tahun).
const CODE_RE = /^(NRT|WPB)-(\d{4})-(\d{3,})$/;

export function formatProjectCode(agency: Agency, year: number, seq: number): string {
  if (!Number.isInteger(seq) || seq < 1) throw new Error("Nomor urut harus bilangan bulat >= 1");
  return `${agency}-${year}-${String(seq).padStart(3, "0")}`;
}

export function parseProjectCode(code: string): { agency: Agency; year: number; seq: number } | null {
  const m = CODE_RE.exec(code);
  if (!m) return null;
  return { agency: m[1] as Agency, year: Number(m[2]), seq: Number(m[3]) };
}

/** Nomor urut berikutnya dari daftar kode yang sudah ada untuk agency+tahun yang sama. */
export function nextSeq(existingCodes: string[], agency: Agency, year: number): number {
  let max = 0;
  for (const c of existingCodes) {
    const p = parseProjectCode(c);
    if (p && p.agency === agency && p.year === year && p.seq > max) max = p.seq;
  }
  return max + 1;
}
