// Berkas (PDF atau gambar) yang dibaca AI untuk mengisi lead atau menyusun kartu brand. Berkas hanya
// diteruskan ke layanan AI pada saat itu dan tidak disimpan di aplikasi (tabel files milik proyek).
import { fmtBytes } from "./util.ts";

export const MAX_BRIEF_FILES = 5;
/** Per berkas. Batas API untuk satu gambar 10 MB setelah base64, kira-kira 7,5 MB mentah. */
export const MAX_BRIEF_FILE_BYTES = 7 * 1024 * 1024;
/** Total satu kali kirim. Berkas dipegang di memori server (1 GB), jadi sengaja kecil. */
export const MAX_BRIEF_TOTAL_BYTES = 10 * 1024 * 1024;
/** Tiap halaman PDF dibaca sebagai teks dan gambar (ribuan token), jadi brief panjang mahal. */
export const MAX_BRIEF_PDF_PAGES = 50;
export const BRIEF_ACCEPT = "application/pdf,image/jpeg,image/png,image/webp";

/** Batas yang sama untuk pemilih file di browser; server memeriksa ulang lewat checkBriefFiles. */
export const BRIEF_LIMITS = { accept: BRIEF_ACCEPT, maxFiles: MAX_BRIEF_FILES, maxFileBytes: MAX_BRIEF_FILE_BYTES, maxTotalBytes: MAX_BRIEF_TOTAL_BYTES };

export type BriefMime = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
export type BriefFile = { name: string; mime: BriefMime; data: Buffer };

/** Jenis berkas dari isi (magic bytes), bukan dari nama atau jenis yang dikirim browser. */
export function sniffBrief(b: Uint8Array): BriefMime | null {
  const at = (i: number, s: string) => s.split("").every((c, k) => b[i + k] === c.charCodeAt(0));
  if (at(0, "%PDF-")) return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && at(1, "PNG\r\n")) return "image/png";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  return null;
}

/**
 * Jumlah halaman PDF bila terbaca: /Count terbesar di dekat simpul /Type /Pages.
 * Usaha terbaik saja. PDF yang menyimpan daftar halamannya terkompresi mengembalikan null,
 * dan pemeriksaan dilewati (pagar kerasnya tetap batas ukuran dan pagu biaya AI).
 */
export function pdfPagesHint(b: Buffer): number | null {
  const s = b.toString("latin1");
  let max: number | null = null;
  for (const m of s.matchAll(/\/Type\s*\/Pages\b/g)) {
    const from = Math.max(0, m.index - 300);
    for (const c of s.slice(from, m.index + 300).matchAll(/\/Count\s+(\d{1,6})\b/g)) max = Math.max(max ?? 0, Number(c[1]));
  }
  return max;
}

export function checkBriefFiles(raw: { name: string; data: Buffer }[]): { ok: true; files: BriefFile[] } | { ok: false; error: string } {
  if (raw.length > MAX_BRIEF_FILES) return { ok: false, error: `Maks ${MAX_BRIEF_FILES} file sekali kirim.` };
  if (raw.reduce((n, f) => n + f.data.length, 0) > MAX_BRIEF_TOTAL_BYTES) return { ok: false, error: `Total file kebesaran (maks ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).` };
  const files: BriefFile[] = [];
  for (const f of raw) {
    const name = f.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120) || "berkas";
    if (f.data.length > MAX_BRIEF_FILE_BYTES) return { ok: false, error: `"${name}" terlalu besar (maks ${fmtBytes(MAX_BRIEF_FILE_BYTES)} per berkas).` };
    const mime = sniffBrief(f.data);
    if (!mime) return { ok: false, error: `"${name}" bukan PDF, JPG, PNG, atau WebP.` };
    if (mime === "application/pdf") {
      const pages = pdfPagesHint(f.data);
      if (pages !== null && pages > MAX_BRIEF_PDF_PAGES) return { ok: false, error: `"${name}" berisi ${pages} halaman. Maksimal ${MAX_BRIEF_PDF_PAGES} halaman; kirim bagian yang penting saja.` };
    }
    files.push({ name, mime, data: f.data });
  }
  return { ok: true, files };
}
