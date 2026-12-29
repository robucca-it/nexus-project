/** Warna seri grafik, urutan tetap (aman untuk buta warna antarseri yang berdampingan). Web: var(--s1..8) di globals.css; PDF: kolom terang. */
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"] as const;
/** Akun ke-9 dan seterusnya abu-abu: warna tidak diulang. */
export const seriesHex = (i: number) => SERIES[i] ?? "#8e8e93";
export const seriesVar = (i: number) => (i < SERIES.length ? `var(--s${i + 1})` : "var(--t-gray)");
