// Dua bahasa antarmuka: Indonesia (bawaan) dan Inggris.
//
// Aturannya satu: teks dibuat dengan m(id, en), ditampilkan dengan t().
//   - m() menyimpan kedua bahasa dalam satu string (dibatasi karakter kontrol U+001E/1F/1D). Bentuknya tetap
//     string supaya bisa lewat Error.message, kolom database, JSON, dan ?err= di URL tanpa diubah;
//     pesan yang tersimpan pun tampil dalam bahasa pembacanya, bukan bahasa pembuatnya.
//   - t() memilih bahasa saat ditampilkan: getT() di server (lib/i18nServer.ts), useT() di komponen
//     client (lib/ui/Lang.tsx). t(id, en) juga bisa dipakai langsung untuk teks di dalam komponen.
//   - Teks yang keluar dari antarmuka (prompt AI, WhatsApp, CSV) dipilih eksplisit dengan pick(teks, "id").
// String biasa tanpa pemisah (data pengguna, pesan lama di database) lewat apa adanya.
import { fmtBytes, fmtDate } from "./util.ts";

export const LANGS = { id: "Bahasa Indonesia", en: "English" } as const;
export type Lang = keyof typeof LANGS;
export const DEFAULT_LANG: Lang = "id";
export const LANG_COOKIE = "narta-lang";

export const parseLang = (v: unknown): Lang => (v === "en" ? "en" : DEFAULT_LANG);

/** Satu teks dalam dua bahasa. Sisipan yang juga dua bahasa ikut terpilih per bahasa. */
export const m = (id: string, en: string): string => `\u001e${pick(id, "id")}\u001f${pick(en, "en")}\u001d`;

// Penutup opsional: teks yang terpotong batas kolom (mis. 500 karakter) tetap terbaca.
const PACKED = /\u001e([^\u001f\u001d]*)(?:\u001f([^\u001d]*))?(?:\u001d|$)/g;

/** Ambil satu bahasa. Teks m() yang tersisip atau digabung di dalam string lain ikut terpilih. */
export function pick(text: string, lang: Lang): string {
  return text.includes("\u001e") ? text.replace(PACKED, (_, id: string, en?: string) => (lang === "en" ? en ?? id : id)) : text;
}

/** Bentuk tunggal/jamak kata bahasa Inggris: plural(1, "card") = "card". */
export const plural = (n: number, one: string): string => (n === 1 ? one : `${one}s`);

/** pick() untuk seluruh teks di dalam objek (isi permintaan ke API AI). */
export function pickDeep<V>(v: V, lang: Lang): V {
  if (typeof v === "string") return pick(v, lang) as V;
  if (Array.isArray(v)) return v.map((x) => pickDeep(x, lang)) as V;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, pickDeep(x, lang)])) as V;
  }
  return v;
}

export const locale = (lang: Lang) => (lang === "en" ? "en-GB" : "id-ID");

export type T = {
  (text: string, en?: string): string;
  lang: Lang;
  /** Tag bahasa untuk Intl dan toLocaleString. */
  locale: string;
  date: (iso: string | null | undefined, year?: boolean) => string;
  bytes: (n: number) => string;
  /** "2026-12" -> "Desember 2026" / "December 2026". */
  month: (ym: string) => string;
  /** "2026-12-22" -> "Selasa, 22 Desember 2026" / "Tuesday, 22 December 2026". */
  day: (iso: string, year?: boolean) => string;
};

export function makeT(lang: Lang): T {
  const t = (text: string, en?: string) => pick(en !== undefined && lang === "en" ? en : text, lang);
  return Object.assign(t, {
    lang,
    locale: locale(lang),
    date: (iso: string | null | undefined, year = false) => fmtDate(iso, year, locale(lang)),
    bytes: (n: number) => fmtBytes(n, locale(lang)),
    month: (ym: string) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString(locale(lang), { month: "long", year: "numeric", timeZone: "UTC" }),
    day: (iso: string, year = true) =>
      new Date(`${iso}T00:00:00Z`).toLocaleDateString(locale(lang), { weekday: "long", day: "numeric", month: "long", year: year ? "numeric" : undefined, timeZone: "UTC" }),
  });
}
