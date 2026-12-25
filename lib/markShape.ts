// Tanda area pada gambar ("ubah bagian ini saja"): goresan kuas dari pratinjau gambar. Disimpan sebagai angka,
// bukan gambar, jadi server menggambar ulang sendiri dan tidak menerima berkas dari browser. Dipakai browser
// (lib/ui/MarkEditor.tsx) dan server (lib/markImage.ts); tanpa dependensi.

/** Koordinat 0..SCALE terhadap lebar (x), tinggi (y), dan sisi terpendek (w) gambar. */
export const MARK_SCALE = 10_000;
export const MAX_STROKES = 80;
/** Jumlah titik seluruh goresan. */
export const MAX_POINTS = 6000;
const MIN_BRUSH = 50;
const MAX_BRUSH = 4000;

/** `w` = lebar kuas; `fill` = goresan melingkar, bagian dalamnya ikut ditandai; `p` = x, y berselang-seling. */
export type MarkStroke = { w: number; fill?: true; p: number[] };
export type Mark = MarkStroke[];

const int = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** Tanda dari browser atau DB; null bila bentuknya tidak sah. Hanya angka dalam batas yang lolos. */
export function parseMark(raw: unknown): Mark | null {
  if (typeof raw !== "string" || raw.length > 200_000) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_STROKES) return null;
  const out: Mark = [];
  let points = 0;
  for (const s of v as { w?: unknown; fill?: unknown; p?: unknown }[]) {
    if (!s || typeof s !== "object" || !int(s.w, MIN_BRUSH, MAX_BRUSH) || !Array.isArray(s.p) || s.p.length < 2 || s.p.length % 2 !== 0) return null;
    points += s.p.length / 2;
    if (points > MAX_POINTS || !s.p.every((n) => int(n, 0, MARK_SCALE))) return null;
    out.push({ w: s.w, ...(s.fill === true ? { fill: true as const } : {}), p: s.p as number[] });
  }
  return out;
}

/** Goresan yang kembali ke titik awalnya (melingkari objek) dianggap menandai seluruh isinya. Satuan piksel gambar. */
export function isLoop(p: readonly number[], brush: number): boolean {
  if (p.length < 12) return false;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, length = 0;
  for (let i = 0; i < p.length; i += 2) {
    minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
    minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    if (i) length += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  }
  const w = maxX - minX, h = maxY - minY;
  const gap = Math.hypot(p[0] - p[p.length - 2], p[1] - p[p.length - 1]);
  return Math.min(w, h) > brush * 1.5 && gap < Math.max(brush * 1.5, length * 0.12);
}

/** Atribut SVG satu goresan pada gambar berukuran `width` x `height`. Satu titik tetap tergambar sebagai lingkaran. */
export function strokePath(s: MarkStroke, width: number, height: number): { d: string; w: number } {
  const x = (n: number) => Math.round((n * width) / MARK_SCALE * 10) / 10, y = (n: number) => Math.round((n * height) / MARK_SCALE * 10) / 10;
  let d = `M${x(s.p[0])} ${y(s.p[1])}`;
  if (s.p.length === 2) d += "h0.01";
  for (let i = 2; i < s.p.length; i += 2) d += `L${x(s.p[i])} ${y(s.p[i + 1])}`;
  return { d: s.fill ? `${d}Z` : d, w: (s.w * Math.min(width, height)) / MARK_SCALE };
}

/** SVG utuh berisi semua goresan dengan satu warna; `background` undefined = transparan. */
export function markSvg(mark: Mark, width: number, height: number, color: string, background?: string): string {
  const paths = mark.map((s) => {
    const { d, w } = strokePath(s, width, height);
    return `<path d="${d}" stroke-width="${w}" fill="${s.fill ? color : "none"}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${background ? `<rect width="100%" height="100%" fill="${background}"/>` : ""}<g stroke="${color}" stroke-linecap="round" stroke-linejoin="round">${paths.join("")}</g></svg>`;
}
