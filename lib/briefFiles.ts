// Berkas (PDF atau gambar) yang dibaca Sora atau dipakai menyusun kartu brand. Berkas hanya
// diteruskan ke layanan AI pada saat itu dan tidak disimpan di aplikasi (tabel files milik proyek).
import { fmtBytes } from "./util.ts";
import { m } from "./i18n.ts";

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

// "Isi dari dokumen" di halaman brand menerima file jauh lebih besar: dikirim bertahap ke disk server lalu
// ke Files API (lib/docFiles.ts), jadi batasnya tidak bergantung pada memori server.
export const MAX_DOC_BYTES = 1024 ** 3;
/** Batas Files API untuk satu file. PDF di atas ini diringkas dulu (scripts/pdf-ringkas.mjs). */
export const MAX_AI_FILE_BYTES = 500_000_000;
/** Cukup untuk satu folder brand; keluarga font saja bisa belasan file. */
export const MAX_DOC_FILES = 50;
/** Yang bisa dibaca "Isi dari dokumen" (lib/docReaders.ts). Hanya untuk pemilih file; server mengenali jenis dari isinya. */
export const DOC_EXTENSIONS = ["pdf", "ai", "jpg", "jpeg", "png", "webp", "gif", "tif", "tiff", "avif", "svg", "psd", "psb", "ttf", "otf", "ttc", "woff", "woff2", "docx", "pptx", "xlsx", "txt", "md", "csv", "json", "css", "html"];
const DOC_KINDS = m("PDF, gambar, font, Word, PowerPoint, Excel, teks, SVG, AI, atau PSD", "PDF, image, font, Word, PowerPoint, Excel, text, SVG, AI, or PSD");
/** Total halaman PDF sekali kirim. Biaya bertambah per halaman, bukan per MB. */
export const MAX_DOC_PAGES = 100;
/** Potongan unggahan: koneksi yang putus hanya mengulang potongan ini. */
export const DOC_CHUNK_BYTES = 8 * 1024 * 1024;
export const DOC_LIMITS = { accept: [BRIEF_ACCEPT, ...DOC_EXTENSIONS.map((e) => `.${e}`)].join(","), kinds: DOC_KINDS, maxFiles: MAX_DOC_FILES, maxFileBytes: MAX_DOC_BYTES, maxTotalBytes: MAX_DOC_BYTES };

export type BriefMime = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
export type BriefFile = { name: string; mime: BriefMime; data: Buffer };
/** File yang bukan PDF atau foto, sudah diubah menjadi teks dan contoh gambar (lib/docReaders.ts). */
export type ReadFile = { name: string; text: string; images: { mime: "image/jpeg"; data: Buffer }[] };
/** PDF besar: isinya dibaca layanan AI dari Files API, bukan dikirim di dalam permintaan. */
export type RemoteFile = { name: string; mime: "application/pdf"; fileId: string };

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
  if (raw.length > MAX_BRIEF_FILES) return { ok: false, error: m(`Maksimal ${MAX_BRIEF_FILES} file per pengiriman.`, `Maximum ${MAX_BRIEF_FILES} files per submission.`) };
  if (raw.reduce((n, f) => n + f.data.length, 0) > MAX_BRIEF_TOTAL_BYTES) return { ok: false, error: m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(MAX_BRIEF_TOTAL_BYTES)}).`) };
  const files: BriefFile[] = [];
  for (const f of raw) {
    const name = f.name.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 120) || "berkas";
    if (f.data.length > MAX_BRIEF_FILE_BYTES) return { ok: false, error: m(`"${name}" terlalu besar (maksimal ${fmtBytes(MAX_BRIEF_FILE_BYTES)} per file).`, `"${name}" is too large (maximum ${fmtBytes(MAX_BRIEF_FILE_BYTES)} per file).`) };
    const mime = sniffBrief(f.data);
    if (!mime) return { ok: false, error: m(`"${name}" bukan file PDF, JPG, PNG, atau WebP.`, `"${name}" is not a PDF, JPG, PNG, or WebP file.`) };
    if (mime === "application/pdf") {
      const pages = pdfPagesHint(f.data);
      if (pages !== null && pages > MAX_BRIEF_PDF_PAGES) return { ok: false, error: m(`"${name}" berisi ${pages} halaman. Batasnya ${MAX_BRIEF_PDF_PAGES} halaman; kirim bagian yang relevan saja.`, `"${name}" has ${pages} pages. The limit is ${MAX_BRIEF_PDF_PAGES}; send only the relevant section.`) };
    }
    files.push({ name, mime, data: f.data });
  }
  return { ok: true, files };
}
