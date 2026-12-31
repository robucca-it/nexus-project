// Mengubah benda di Tur 3D: warna per bagian, letak, dan putaran. Logika murni (tanpa DOM dan Three.js) supaya mudah
// diuji; geometrinya diurus editor3d.ts, tombolnya di EditViews.tsx, penyimpanannya di lib/modelEdits.ts.
// File desain tidak pernah diubah: perubahan disimpan terpisah, per benda, terhadap keadaan aslinya.
import { fmtLen, kindOf, placeOf, sheet, type Catalog, type Kind, type Material } from "./benda3d.ts";
import { m, pick, type Lang } from "../i18n.ts";

/** Pergeseran titik tengah dalam meter dan putaran terhadap sumbu tegak dalam radian. */
export type Move = [x: number, y: number, z: number, turn: number];
/** Warna satu bagian. `part` = kunci bagian (lihat `Part`), "" = seluruh benda. `grain` = motif bahannya dipertahankan. */
export type Paint = [part: string, color: string, grain: boolean];
export type Edit = { move?: Move; paint?: Paint[] };
export type Edits = Record<number, Edit>;
export type Box = { center: [number, number, number]; size: [number, number, number]; angle: number };

/** Bagian bangunan tetap di tempatnya; yang bisa dipindah hanya perabot, lampu, peralatan, dan hiasan. */
const BUILT = /^(pintu|dinding|lantai|tangga|struktur|atap)/i;
export const movable = (c: Catalog, id: number): boolean => !c.items[id - 1].gone && (c.rough || !BUILT.test(pick(c.cats[kindOf(c, id).cat], "id")));

// ---- letak

const TAU = Math.PI * 2;
/** Putaran dalam (-π, π]. */
export const norm = (a: number): number => { const r = a - TAU * Math.ceil(a / TAU - 0.5); return Math.abs(r) < 1e-9 ? 0 : r; };
/** Memutar titik mendatar terhadap (0,0), searah putaran sumbu tegak Three.js. */
const spun = (x: number, z: number, a: number): [number, number] => [x * Math.cos(a) + z * Math.sin(a), z * Math.cos(a) - x * Math.sin(a)];

export const placed = (b: Box, v: Move | undefined): Box =>
  (v ? { center: [b.center[0] + v[0], b.center[1] + v[1], b.center[2] + v[2]], size: b.size, angle: b.angle + v[3] } : b);
/** Letak baru satu anggota kelompok yang digeser sejauh `d` dan diputar bersama terhadap `pivot`. */
export function carry(base: Box, from: Move | undefined, pivot: [number, number], d: Move): Move {
  const now = placed(base, from).center, [x, z] = spun(now[0] - pivot[0], now[2] - pivot[1], d[3]);
  return [pivot[0] + x + d[0] - base.center[0], now[1] + d[1] - base.center[1], pivot[1] + z + d[2] - base.center[2], norm((from?.[3] ?? 0) + d[3])];
}
/** Dibulatkan ke milimeter dan perseratus derajat; undefined = kembali ke tempat asalnya. */
export function tidy(v: Move): Move | undefined {
  const r = v.map((n, i) => (i < 3 ? Math.round(n * 1000) / 1000 : Math.round(n * 1e4) / 1e4)) as Move;
  return Math.hypot(r[0], r[1], r[2]) < 0.002 && Math.abs(r[3]) < 0.002 ? undefined : r;
}

type Point = [number, number];
const corners = (b: Box): Point[] => ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([i, j]) => {
  const [x, z] = spun((i * b.size[0]) / 2, (j * b.size[2]) / 2, b.angle);
  return [b.center[0] + x, b.center[2] + z];
});
/** Benar bila titik mendatar berada di dalam kotak. */
export function covers(b: Box, x: number, z: number, slack = 0): boolean {
  const [a, c] = spun(x - b.center[0], z - b.center[2], -b.angle);
  return Math.abs(a) <= b.size[0] / 2 + slack && Math.abs(c) <= b.size[2] / 2 + slack;
}
/** Jarak mendatar antara dua kotak dalam cm; 0 = bersentuhan atau bertumpuk. */
export function gap(a: Box, b: Box): number {
  const p = corners(a), q = corners(b);
  // Dua kotak terpisah bila ada sisi yang memisahkannya.
  const apart = [a, b].some((r) => [r.angle, r.angle + Math.PI / 2].some((t) => {
    const [x, z] = spun(1, 0, t), on = (l: Point[]) => l.map(([u, v]) => u * x + v * z), i = on(p), j = on(q);
    return Math.max(...i) < Math.min(...j) || Math.max(...j) < Math.min(...i);
  }));
  if (!apart) return 0;
  const reach = ([x, z]: Point, [ax, az]: Point, [bx, bz]: Point) => {
    const dx = bx - ax, dz = bz - az, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    return Math.hypot(x - ax - dx * t, z - az - dz * t);
  };
  let best = Infinity;
  for (const [from, to] of [[p, q], [q, p]]) for (const c of from) for (let i = 0; i < 4; i++) best = Math.min(best, reach(c, to[i], to[(i + 1) % 4]));
  return best * 100;
}
const low = (b: Box) => b.center[1] - b.size[1] / 2, high = (b: Box) => b.center[1] + b.size[1] / 2;
/** Benar bila keduanya setinggi, jadi jaraknya berarti (lampu gantung tidak dihitung terhadap meja di bawahnya). */
export const level = (a: Box, b: Box): boolean => low(a) < high(b) - 0.02 && low(b) < high(a) - 0.02;
/** Benar bila `b` bertumpu di atas atau di dalam `a` (vas di meja, mesin di konter), jadi ikut saat `a` dipindah. */
export const rests = (a: Box, b: Box): boolean =>
  b.size[0] * b.size[2] < a.size[0] * a.size[2] && low(b) > low(a) + 0.03 && low(b) < high(a) + 0.04 && covers(a, b.center[0], b.center[2]);

// ---- bagian yang bisa diwarnai

/** Segitiga satu benda yang bahan dan warnanya sama di berkas. `mat` diisi bila nomor bahannya di katalog sudah pasti. */
export type Swath = { key: string; name: string; color: string; image: boolean; area: number; mat?: number };
/** Satu bagian benda di mata pengguna: bahan di katalog beserta semua kunci segitiganya. */
export type Part = { mat: number | null; keys: string[]; color: string; image: boolean; area: number };

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s*\d+$/, "");
const apartness = (a: string, b: string) => [1, 3, 5].reduce((n, i) => n + Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)), 0);
const DEFAULT_GREY = "#cccccc"; // warna bawaan pengekspor untuk bidang tanpa bahan

export function matchParts(swaths: Swath[], k: Kind, mats: Material[]): Part[] {
  const total = swaths.reduce((n, s) => n + s.area, 0) || 1, out = new Map<string, Part>();
  const near = (s: Swath, list: [number, number][]) => [...list].sort((p, q) => Math.abs(p[1] - s.area) - Math.abs(q[1] - s.area))[0]?.[0];
  for (const s of swaths) {
    const same = k.mats.filter(([i]) => Boolean(mats[i].image) === s.image);
    let mat = s.mat;
    if (mat === undefined && s.image) mat = near(s, same.filter(([i]) => plain(mats[i].source ?? "") === plain(s.name))) ?? near(s, same);
    if (mat === undefined && !s.image) {
      mat = same.map(([i]) => i).sort((p, q) => apartness(mats[p].color, s.color) - apartness(mats[q].color, s.color)).find((i) => apartness(mats[i].color, s.color) <= 12)
        ?? (s.color === DEFAULT_GREY ? same.find(([i]) => !mats[i].source)?.[0] : undefined);
    }
    if (mat === undefined && s.area < total * 0.03) continue; // serpihan tanpa nama: ikut hanya lewat "Seluruh benda"
    const id = mat === undefined ? s.key : String(mat), had = out.get(id);
    if (had) { had.keys.push(s.key); had.area += s.area; } else out.set(id, { mat: mat ?? null, keys: [s.key], color: s.color, image: s.image, area: s.area });
  }
  return [...out.values()].sort((p, q) => q.area - p.area).slice(0, 8);
}
export const partName = (c: Catalog, p: Part): string => (p.mat === null ? m("Bagian lain", "Other part") : c.mats[p.mat].name);

/** Warna yang berlaku untuk satu kunci: yang khusus bagian itu mengalahkan yang untuk seluruh benda. */
export const paintAt = (list: Paint[] | undefined, key: string): Paint | undefined => list?.find((p) => p[0] === key) ?? list?.find((p) => p[0] === "");
/** Mengganti warna satu bagian; `part` null = seluruh benda, `color` null = kembali ke warna aslinya. */
export function repaint(list: Paint[] | undefined, parts: Part[], part: Part | null, color: string | null, grain: boolean): Paint[] | undefined {
  if (!part) return color ? [["", color, grain]] : undefined;
  const keys = part.keys, whole = list?.find((p) => p[0] === "");
  let rest = (list ?? []).filter((p) => !keys.includes(p[0]));
  // Satu bagian dikembalikan dari benda yang diwarnai seluruhnya: bagian lainnya tetap berwarna.
  if (!color && whole) rest = parts.flatMap((p) => p.keys).filter((k) => !keys.includes(k)).map((k): Paint => { const own = paintAt(list, k)!; return [k, own[1], own[2]]; });
  const next = color ? [...rest, ...keys.map((k): Paint => [k, color, grain])] : rest;
  return next.length ? next : undefined;
}
/** Menyusun perubahan satu benda; null = sama seperti file desain. */
export const edited = (e: Edit): Edit | null => (e.move || e.paint?.length ? { ...(e.move ? { move: e.move } : {}), ...(e.paint?.length ? { paint: e.paint } : {}) } : null);
export function patched(edits: Edits, patch: [number, Edit | null][]): Edits {
  const next = { ...edits };
  for (const [id, e] of patch) if (e) next[id] = e; else delete next[id];
  return next;
}

// ---- tampilan dan CSV

const deg = (turn: number) => Math.round((Math.abs(turn) * 180) / Math.PI);
/** "Dipindah 1,2 m, naik 10 cm, diputar 45°" */
export function moveText(v: Move, lang: Lang): string {
  const flat = Math.hypot(v[0], v[2]) * 100, up = v[1] * 100, p = (id: string, en: string) => pick(m(id, en), lang), out: string[] = [];
  if (flat >= 0.5) out.push(p(`dipindah ${fmtLen(flat, lang)}`, `moved ${fmtLen(flat, lang)}`));
  if (Math.abs(up) >= 0.5) out.push(p(`${up > 0 ? "naik" : "turun"} ${fmtLen(Math.abs(up), lang)}`, `${up > 0 ? "up" : "down"} ${fmtLen(Math.abs(up), lang)}`));
  if (deg(v[3])) out.push(p(`diputar ${deg(v[3])}°`, `rotated ${deg(v[3])}°`));
  const text = out.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
export const paintColors = (e: Edit): string[] => [...new Set((e.paint ?? []).map((p) => p[1].toUpperCase()))];

/** Daftar perubahan untuk diterapkan di file desain: letak baru dalam koordinat model, sumbu tegak = tinggi. */
export function editsCsv(c: Catalog, edits: Edits, partsOf: (id: number) => Part[], lang: Lang): string {
  const p = (s: string | undefined) => (s ? pick(s, lang) : ""), cm = (v: number) => Math.round(v * 1000) / 10;
  const head = [m("No", "No"), m("Nama", "Name"), m("Lantai", "Floor"), m("Ruang", "Room"), m("Geser X (cm)", "Shift X (cm)"), m("Geser Y (cm)", "Shift Y (cm)"), m("Naik (cm)", "Up (cm)"), m("Putar (derajat)", "Rotation (degrees)"),
    m("Warna baru", "New colour"), m("Nama di file desain", "Name in design file")].map((h) => pick(h, lang));
  const rows = Object.entries(edits).map(([key, e]) => {
    const id = Number(key), it = c.items[id - 1], k = kindOf(c, id), place = placeOf(c, it), v = e.move, parts = e.paint ? partsOf(id) : [];
    const colors = (e.paint ?? []).flatMap(([part, color]) => {
      if (!part) return [`${p(m("Seluruh benda", "Whole object"))} ${color.toUpperCase()}`];
      const at = parts.find((x) => x.keys.includes(part));
      return at && at.keys[0] !== part ? [] : [`${at ? p(partName(c, at)) : p(m("Bagian lain", "Other part"))} ${color.toUpperCase()}`];
    });
    // Sumbu mendatar kedua model (z) berlawanan arah dengan sumbu Y di SketchUp.
    return [id, p(k.name), p(place[0]), p(place[1]), v ? cm(v[0]) : null, v ? cm(-v[2]) : null, v ? cm(v[1]) : null, v ? Math.round((v[3] * 1800) / Math.PI) / 10 : null, colors.join(", "), k.source ?? ""];
  });
  return sheet([head, ...rows], lang);
}
