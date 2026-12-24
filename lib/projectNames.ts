// Kode proyek (NRT-YYYY-NNN / WPB-YYYY-NNN) hanya untuk internal sistem: urutan, dan isian alat Sora.
// Di tampilan yang dipakai nama proyek (permintaan Hans 2026-12-24). Teks yang sudah tersimpan atau
// ditulis AI bisa masih memuat kode, jadi diganti di sini saat ditampilkan; data aslinya tidak diubah.
// Nomor invoice (NRT-INV-0001-2026) bukan kode proyek dan tidak ikut terganti.
import type { DB } from "./db.ts";

const CODE = /\b(?:NRT|WPB)-\d{4}-\d{3,}\b/gi;

/** Nama untuk daftar pilihan: judul bisa sama, jadi klien ikut disebut. */
export const projectLabel = (p: { title: string; client: string }) => `${p.title} · ${p.client}`;

/**
 * Ganti kode proyek di dalam teks dengan nama proyeknya. `agency` = divisi yang boleh dilihat pembaca
 * (null = semua); proyek yang terhapus atau di luar divisinya tidak dibuka namanya.
 */
export function hideCodes(conn: DB, agency: string | null, text: string): string {
  const found = new Set(text.match(CODE) ?? []);
  if (found.size === 0) return text;
  const find = conn.prepare("SELECT title FROM projects WHERE code=? COLLATE NOCASE AND (? IS NULL OR agency=?)").pluck();
  // Kode terpanjang dulu: NRT-2026-1001 tidak boleh kena penggantian NRT-2026-100.
  for (const code of [...found].sort((a, b) => b.length - a.length)) {
    const title = find.get(code, agency, agency) as string | undefined;
    const name = title ?? "proyek lain";
    // Kode yang berdampingan dengan judulnya cukup jadi satu judul.
    if (title) for (const pair of [`${code} · ${title}`, `${code}: ${title}`, `${code} - ${title}`, `${code} (${title})`, `${code} ${title}`, `${title} (${code})`, `${title} · ${code}`, `${title} - ${code}`]) text = text.replaceAll(pair, () => title);
    text = text.replaceAll(code, () => name);
  }
  return text;
}
