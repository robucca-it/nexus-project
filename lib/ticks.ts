/** Garis bantu sumbu: 3 sampai 5 angka bulat yang mencakup seluruh nilai. */
export function niceTicks(min: number, max: number): number[] {
  const raw = Math.max(1, (max - min) / 3);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) ?? raw);
  const from = Math.floor(min / step) * step;
  const out = [from];
  while (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

/**
 * Label sumbu: 2.500, "12 rb", "1,2 jt". Bila penyingkatan membulatkan salah satunya (rentang sempit, mis. pengikut
 * 125.000.200), semuanya ditulis utuh. Ditulis sendiri supaya sama persis di server dan peramban.
 */
export function tickLabels(ticks: number[], lang: "id" | "en"): string[] {
  const full = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "id" ? "." : ",");
  const unit = (n: number) => (n >= 1e6 ? 1e6 : n >= 1e4 ? 1e3 : 1);
  if (ticks.some((n) => !Number.isInteger((n * 10) / unit(n)))) return ticks.map(full);
  return ticks.map((n) => {
    const u = unit(n), s = String(Math.round((n * 10) / u) / 10);
    return u === 1 ? full(n) : `${lang === "id" ? s.replace(".", ",") : s}${u === 1e6 ? (lang === "id" ? " jt" : "M") : lang === "id" ? " rb" : "K"}`;
  });
}

/** Angka besar yang ringkas: 20.360, "241,1 rb", "1,2 jt". Mulai 100.000 disingkat. */
export function compact(n: number, lang: "id" | "en"): string {
  const comma = (s: string) => (lang === "id" ? s.replace(".", ",") : s);
  if (Math.abs(n) < 100_000) return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, lang === "id" ? "." : ",");
  const [u, name] = Math.abs(n) >= 999_950 ? [1e6, lang === "id" ? " jt" : "M"] : [1e3, lang === "id" ? " rb" : "K"];
  return `${comma(String(Math.round((n * 10) / u) / 10))}${name}`;
}

/** Lengkung kubik monoton: melewati semua titik tanpa pernah melampaui nilai aslinya, jadi tidak ada puncak palsu. */
export function smoothPath(pts: (readonly [number, number])[]): string {
  const f = (v: number) => v.toFixed(2);
  if (pts.length < 2) return pts.map(([x, y]) => `M${f(x)} ${f(y)}`).join("");
  const slope = pts.slice(1).map(([x, y], i) => (y - pts[i][1]) / (x - pts[i][0]));
  const tan = pts.map((_, i) => {
    const a = slope[i - 1], b = slope[i];
    if (a === undefined) return b;
    if (b === undefined) return a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return pts.map(([x, y], i) => {
    if (i === 0) return `M${f(x)} ${f(y)}`;
    const [px, py] = pts[i - 1], h = (x - px) / 3;
    return `C${f(px + h)} ${f(py + tan[i - 1] * h)} ${f(x - h)} ${f(y - tan[i] * h)} ${f(x)} ${f(y)}`;
  }).join("");
}
