// Data benda di model Tur 3D: nama, ukuran, bahan, letak. Logika murni (tanpa DOM dan Three.js) supaya mudah diuji;
// memilih benda di layar ada di inspect3d.ts, panelnya di BendaPanel.tsx.
//
// Isi berkas GLB (dibuat skrip katalog, lihat catatan proyek):
// - simpul teratas `extras.benda` = katalog di bawah, dengan nama kolom pendek supaya berkas tetap kecil;
// - atribut titik `_OBJEK` = nomor benda (urutan di `item` + 1), 0 = bukan benda.
// GLB lain tetap bisa diketuk: katalognya disusun dari nama komponen di berkas (inspect3d.ts, `sceneCatalog`).
import { m, pick, type Lang } from "../i18n.ts";

/** Ukuran panjang, lebar, tinggi dalam cm; null = tidak diketahui. */
export type Size = [number | null, number | null, number | null];
export type Material = { name: string; color: string; image?: string; tile?: [number, number]; opacity?: number; source?: string };
export type Unit = "cm" | "m" | "m2" | "m3" | "kg" | "deg" | "ratio" | "people" | "people+bench" | "";
/** `ref` = batas bawah dan atas acuan, `src` = asal acuannya. */
export type Fact = { label: string; value: number | string; unit: Unit; ref?: [number | null, number | null]; src?: string };
export type Kind = {
  name: string; cat: number; size: Size; round: boolean; shape: "object" | "wall" | "flat";
  mats: [index: number, area: number][]; more: number; facts: Fact[]; source?: string; note?: string; guessed: boolean;
};
export type Item = {
  id: number; kind: number; floor: number; room: number; center: [number, number, number]; base: number;
  facts: Fact[]; near: [id: number, cm: number][]; wall?: [id: number, cm: number]; table?: number; bench?: number;
  /** Benda tambahan yang sudah dihapus (added3d.ts). Nomornya tidak dipakai lagi, supaya nomor benda lain tidak bergeser. */
  gone?: true;
};
export type Catalog = {
  cats: string[]; floors: { name: string; level: number }[]; rooms: string[]; mats: Material[]; kinds: Kind[]; items: Item[];
  seats: { floor: number; seats: number }[];
  /** true = disusun dari nama komponen di berkas, jadi ukurannya mengikuti skala berkas. */
  rough: boolean;
};

// ---- membaca dari berkas

const MAX_ITEMS = 65_535, MAX_LIST = 20_000;
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error("bentuk");
  return v as Record<string, unknown>;
};
const list = (v: unknown, max = MAX_LIST): unknown[] => {
  if (!Array.isArray(v) || v.length > max) throw new Error("daftar");
  return v;
};
const opt = <V>(v: unknown, f: (v: unknown) => V): V | undefined => (v === undefined || v === null ? undefined : f(v));
const num = (v: unknown): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error("angka");
  return v;
};
const idx = (v: unknown, n: number, from = 0): number => {
  const i = num(v);
  if (!Number.isInteger(i) || i < from || i >= n) throw new Error("nomor");
  return i;
};
const plain = (v: unknown): string => {
  if (typeof v !== "string" || v.length > 300) throw new Error("teks");
  return v.replace(/[\u0000-\u001f]/g, " ");
};
/** [Indonesia, Inggris] menjadi satu teks m(). */
const both = (v: unknown): string => {
  const [id, en] = list(v, 2);
  return m(plain(id), plain(en));
};
const pair = (v: unknown): [number, number] => {
  const [a, b] = list(v, 2);
  return [num(a), num(b)];
};
const UNITS: Record<string, Unit> = { cm: "cm", m: "m", m2: "m2", m3: "m3", kg: "kg", deg: "deg", banding: "ratio", orang: "people", "orang+bangku": "people+bench", "": "" };

/** Membaca katalog dari `extras`. Isi berkas tidak dipercaya: yang tidak sesuai bentuknya dianggap tidak ada. */
export function readCatalog(extras: unknown): Catalog | null {
  const raw = (extras as { benda?: unknown } | null | undefined)?.benda;
  if (!raw || typeof raw !== "object") return null;
  try {
    const r = obj(raw);
    if (r.v !== 1) return null;
    const cats = list(r.kategori).map(both), levels = list(r.elev).map(num), rooms = list(r.ruang).map(both), sources = list(r.sumber).map(both);
    const floors = list(r.lantai).map((n, i) => ({ name: both(n), level: num(levels[i]) }));
    const mats = list(r.bahan).map((v): Material => {
      const b = obj(v), color = plain(b.w), image = opt(b.g, (g) => (typeof g === "string" && g.length < 200_000 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(g) ? g : undefined));
      if (!/^#[0-9a-f]{6}$/i.test(color)) throw new Error("warna");
      return { name: both(b.n), color, image, tile: opt(b.u, pair), opacity: opt(b.a, num), source: opt(b.s, plain) };
    });
    const fact = (v: unknown): Fact => {
      const [id, en, value, unit, ref, src] = list(v, 6);
      const u = UNITS[plain(unit)];
      if (u === undefined) throw new Error("satuan");
      const f: Fact = { label: m(plain(id), plain(en)), value: Array.isArray(value) ? both(value) : num(value), unit: u };
      if (ref) {
        const [lo, hi] = list(ref, 2);
        f.ref = [opt(lo, num) ?? null, opt(hi, num) ?? null];
        f.src = opt(src, (i) => sources[idx(i, sources.length)]);
      }
      return f;
    };
    const kinds = list(r.jenis).map((v): Kind => {
      const k = obj(v), d = list(k.d, 3);
      return {
        name: both(k.n), cat: idx(k.k, cats.length), size: [0, 1, 2].map((i) => opt(d[i], num) ?? null) as Size, round: k.b === 1,
        shape: k.p === 1 ? "wall" : k.p === 2 ? "flat" : "object",
        mats: list(k.m).map((e) => { const [i, a] = pair(e); return [idx(i, mats.length), a]; }),
        more: opt(k.l, num) ?? 0, facts: opt(k.x, (x) => list(x).map(fact)) ?? [], source: opt(k.s, plain), note: opt(k.i, both), guessed: k.t === 1,
      };
    });
    const all = list(r.item, MAX_ITEMS);
    const link = (v: unknown): [number, number] => { const [i, cm] = pair(v); return [idx(i, all.length + 1, 1), cm]; };
    const items = all.map((v, i): Item => {
      const [kind, floor, room, at, base, extra] = list(v, 6);
      const [x, y, z] = list(at, 3).map(num), e = extra ? obj(extra) : {};
      return {
        id: i + 1, kind: idx(kind, kinds.length), floor: idx(floor, floors.length + 1, 1) - 1, room: idx(room, rooms.length, -1), center: [x, y, z].map(num) as [number, number, number], base: num(base),
        facts: opt(e.x, (f) => list(f).map(fact)) ?? [], near: opt(e.s, (s) => list(s).map(link)) ?? [], wall: opt(e.w, link),
        table: opt(e.m, (n) => idx(n, all.length + 1, 1)), bench: opt(e.g, (n) => idx(n, all.length + 1, 1)),
      };
    });
    const seats = list(r.kursi).map((v) => { const [f, n] = pair(v); return { floor: idx(f, floors.length + 1, 1) - 1, seats: n }; });
    return items.length ? { cats, floors, rooms, mats, kinds, items, seats, rough: false } : null;
  } catch {
    return null;
  }
}

// ---- menampilkan angka

const LOC = { id: "id-ID", en: "en-GB" } as const;
export const fmtNum = (n: number, lang: Lang, digits = 2): string => n.toLocaleString(LOC[lang], { maximumFractionDigits: digits });
/** Panjang dari cm: di bawah 3 m ditulis cm, selebihnya meter. */
export const fmtLen = (cm: number, lang: Lang): string => (Math.abs(cm) < 300 ? `${fmtNum(cm, lang, 1)} cm` : `${fmtNum(cm / 100, lang)} m`);

const UNIT_TEXT: Partial<Record<Unit, string>> = { m: "m", m2: "m²", m3: "m³", kg: "kg", deg: "°" };
export function fmtFact(f: Pick<Fact, "value" | "unit">, lang: Lang): string {
  if (typeof f.value === "string") return pick(f.value, lang);
  if (f.unit === "cm") return fmtLen(f.value, lang);
  if (f.unit === "ratio") return `1 : ${fmtNum(f.value, lang, 1)}`;
  if (f.unit === "people") return pick(m(`${f.value} orang`, f.value === 1 ? "1 person" : `${f.value} people`), lang);
  if (f.unit === "people+bench") return pick(m(`${f.value} orang, ditambah bangku`, `${f.value} people, plus the bench`), lang);
  const n = fmtNum(f.value, lang, f.unit === "m3" && Math.abs(f.value) < 1 ? 3 : 2);
  return f.unit === "deg" ? `${n}°` : UNIT_TEXT[f.unit] ? `${n} ${UNIT_TEXT[f.unit]}` : n;
}

export type RefState = "in" | "low" | "high";
/** Dibandingkan dengan acuan. Selisih sampai 1% (pembulatan ukuran di gambar) masih dianggap sesuai. */
export function refState(f: Fact): RefState | null {
  if (!f.ref || typeof f.value !== "number") return null;
  const [lo, hi] = f.ref;
  if (lo !== null && f.value < lo * 0.99) return "low";
  if (hi !== null && f.value > hi * 1.01) return "high";
  return "in";
}
export function refText(f: Fact, lang: Lang): string {
  if (!f.ref) return "";
  const [lo, hi] = f.ref, show = (v: number) => fmtFact({ value: v, unit: f.unit }, lang);
  if (lo === null) return pick(m(`paling besar ${show(hi!)}`, `at most ${show(hi!)}`), lang);
  if (hi === null) return pick(m(`paling kecil ${show(lo)}`, `at least ${show(lo)}`), lang);
  return lo === hi ? show(lo) : `${fmtNum(lo, lang)}–${show(hi)}`;
}

const AXES: Record<Kind["shape"], [string, string, string]> = {
  object: [m("Panjang", "Length"), m("Lebar", "Width"), m("Tinggi", "Height")],
  wall: [m("Panjang", "Length"), m("Tebal", "Thickness"), m("Tinggi", "Height")],
  flat: [m("Panjang", "Length"), m("Lebar", "Width"), m("Tebal", "Thickness")],
};
/** Ukuran benda sebagai baris berlabel; benda bundar memakai diameter. */
export function sizeRows(k: Kind): { label: string; cm: number }[] {
  const [l, w, h] = k.size, names = AXES[k.shape];
  if (k.round && l !== null) return [{ label: m("Diameter", "Diameter"), cm: l }, ...(h !== null ? [{ label: names[2], cm: h }] : [])];
  return [l, w, h].flatMap((cm, i) => (cm === null ? [] : [{ label: names[i], cm }]));
}
/** Ukuran ringkas satu baris, satuannya seragam: "70 × 70 × 70 cm". */
export function sizeText(k: Kind, lang: Lang): string {
  const rows = sizeRows(k).map((r) => r.cm);
  if (!rows.length) return "";
  const metres = Math.max(...rows) >= 300;
  const text = rows.map((cm) => (metres ? fmtNum(cm / 100, lang) : fmtNum(cm, lang, 1))).join(" × ");
  return `${k.round ? "Ø " : ""}${text} ${metres ? "m" : "cm"}`;
}

// ---- menjawab pertanyaan panel

export const kindOf = (c: Catalog, id: number): Kind => c.kinds[c.items[id - 1].kind];
/** Benda yang masih ada di model. */
export const present = (c: Catalog): Item[] => c.items.filter((it) => !it.gone);
export const nameOf = (c: Catalog, id: number): string => kindOf(c, id).name;
export function placeOf(c: Catalog, it: Item): string[] {
  return [c.floors[it.floor]?.name, c.rooms[it.room]].filter((x): x is string => Boolean(x));
}
/** Semua benda yang jenisnya sama persis, urut nomor. */
export const sameKind = (c: Catalog, id: number): number[] => c.items.filter((o) => o.kind === c.items[id - 1].kind).map((o) => o.id);
/** Kursi, sofa, dan bangku yang memakai meja ini. */
export const seatsAt = (c: Catalog, table: number): number[] => {
  const bench = c.items[table - 1].bench;
  return [...c.items.filter((o) => o.table === table).map((o) => o.id), ...(bench ? [bench] : [])];
};

export type MaterialUse = { mat: number; area: number; items: number[] };
/** Pemakaian tiap bahan di seluruh model, dari yang terluas. */
export function materialUse(c: Catalog): MaterialUse[] {
  const use = new Map<number, MaterialUse>();
  for (const it of present(c)) for (const [mat, area] of c.kinds[it.kind].mats) {
    let u = use.get(mat);
    if (!u) use.set(mat, (u = { mat, area: 0, items: [] }));
    u.area += area;
    u.items.push(it.id);
  }
  return [...use.values()].sort((a, b) => b.area - a.area);
}

export type Group = { key: string; name: string; cat: number; kinds: number[]; items: number[] };
export type Filter = { text?: string; floor?: number | null; cat?: number | null };
const fold = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/** Benda dikelompokkan per nama, sesuai pencarian (nama, bahan, ruang, nama di file desain), lantai, dan kategori. */
export function groups(c: Catalog, f: Filter, lang: Lang): Group[] {
  const words = fold(f.text ?? "").split(/\s+/).filter(Boolean);
  const kindText = c.kinds.map((k) => fold([k.name, c.cats[k.cat], k.source ?? "", ...k.mats.map(([i]) => c.mats[i].name)].map((s) => pick(s, lang)).join(" ")));
  const roomText = c.rooms.map((r) => fold(pick(r, lang)));
  const out = new Map<string, Group>();
  for (const it of present(c)) {
    const k = c.kinds[it.kind];
    if (f.floor != null && it.floor !== f.floor) continue;
    if (f.cat != null && k.cat !== f.cat) continue;
    if (words.length) {
      const text = `${kindText[it.kind]} ${roomText[it.room] ?? ""}`;
      if (!words.every((w) => text.includes(w))) continue;
    }
    const key = `${k.cat}|${k.name}`;
    let g = out.get(key);
    if (!g) out.set(key, (g = { key, name: k.name, cat: k.cat, kinds: [], items: [] }));
    if (!g.kinds.includes(it.kind)) g.kinds.push(it.kind);
    g.items.push(it.id);
  }
  return [...out.values()].sort((a, b) => a.cat - b.cat || b.items.length - a.items.length || pick(a.name, lang).localeCompare(pick(b.name, lang), lang));
}

// ---- keluar dari aplikasi: teks salinan dan CSV

/** Rincian satu benda sebagai teks biasa, untuk ditempel di WhatsApp atau catatan. */
export function itemText(c: Catalog, id: number, lang: Lang): string {
  const it = c.items[id - 1], k = kindOf(c, id), p = (s: string) => pick(s, lang);
  const lines = [p(k.name), [p(c.cats[k.cat] ?? ""), ...placeOf(c, it).map(p)].filter(Boolean).join(", ")];
  for (const r of sizeRows(k)) lines.push(`${p(r.label)}: ${fmtLen(r.cm, lang)}`);
  for (const f of [...it.facts, ...k.facts]) lines.push(`${p(f.label)}: ${fmtFact(f, lang)}${f.ref ? ` (${pick(m("acuan", "reference"), lang)} ${refText(f, lang)})` : ""}`);
  if (k.mats.length) lines.push(`${pick(m("Bahan", "Materials"), lang)}:`, ...k.mats.map(([i, a]) => `- ${p(c.mats[i].name)}, ${fmtNum(a, lang)} m²`));
  if (k.note) lines.push(p(k.note));
  return lines.filter(Boolean).join("\n");
}

/** Sel CSV. Awalan rumus Excel dimatikan, karena nama komponen berasal dari berkas yang diunggah. */
const cell = (v: string | number | null | undefined, lang: Lang): string => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return lang === "id" ? String(v).replace(".", ",") : String(v);
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
// Excel berbahasa Indonesia membaca titik koma sebagai pemisah kolom dan koma sebagai desimal.
export const sheet = (rows: (string | number | null | undefined)[][], lang: Lang) =>
  "\uFEFF" + rows.map((r) => r.map((v) => cell(v, lang)).join(lang === "id" ? ";" : ",")).join("\r\n") + "\r\n";
const heads = (h: string[], lang: Lang) => h.map((x) => pick(x, lang));

export function itemsCsv(c: Catalog, ids: number[], lang: Lang): string {
  const p = (s: string | undefined) => (s ? pick(s, lang) : "");
  const head = heads([m("No", "No"), m("Nama", "Name"), m("Kategori", "Category"), m("Lantai", "Floor"), m("Ruang", "Room"), m("Panjang (cm)", "Length (cm)"), m("Lebar atau tebal (cm)", "Width or thickness (cm)"),
    m("Tinggi (cm)", "Height (cm)"), m("Tinggi dari lantai (cm)", "Height above floor (cm)"), m("Bahan", "Materials"), m("Rincian", "Details"), m("Nama di file desain", "Name in design file")], lang);
  const rows = ids.map((id) => {
    const it = c.items[id - 1], k = kindOf(c, id);
    return [id, p(k.name), p(c.cats[k.cat]), p(c.floors[it.floor]?.name), p(c.rooms[it.room]), ...k.size, k.shape === "flat" ? null : it.base,
      k.mats.map(([i, a]) => `${p(c.mats[i].name)} ${fmtNum(a, lang)} m²`).join(", "), [...it.facts, ...k.facts].map((f) => `${p(f.label)} ${fmtFact(f, lang)}`).join(", "), k.source ?? ""];
  });
  return sheet([head, ...rows], lang);
}
export function materialsCsv(c: Catalog, lang: Lang): string {
  const head = heads([m("Bahan", "Material"), m("Luas total (m²)", "Total area (m²)"), m("Jumlah benda", "Objects"), m("Warna", "Colour"), m("Ukuran ubin tekstur (cm)", "Texture tile (cm)"), m("Nama di file desain", "Name in design file")], lang);
  return sheet([head, ...materialUse(c).map((u) => {
    const b = c.mats[u.mat];
    return [pick(b.name, lang), Math.round(u.area * 100) / 100, u.items.length, b.color, b.tile ? b.tile.map((n) => fmtNum(n, lang)).join(" x ") : "", b.source ?? ""];
  })], lang);
}

// ---- ukuran di layar

/**
 * Kotak pembungkus terkecil yang boleh berputar terhadap sumbu tegak, dari titik xyz berurutan. Meja yang diputar 30°
 * dibingkai mengikuti sisinya, bukan mengikuti sumbu bangunan.
 */
export function turnedBox(pts: ArrayLike<number>): { center: [number, number, number]; size: [number, number, number]; angle: number } | null {
  const n = Math.floor(pts.length / 3);
  if (!n) return null;
  const jump = Math.max(1, Math.floor(n / 600));
  const span = (angle: number, every: number) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let i = 0; i < n; i += every) {
      const x = pts[i * 3], z = pts[i * 3 + 2], a = x * c - z * s, b = x * s + z * c;
      if (a < a0) a0 = a; if (a > a1) a1 = a; if (b < b0) b0 = b; if (b > b1) b1 = b;
    }
    return [a0, a1, b0, b1] as const;
  };
  let angle = 0, best = Infinity;
  for (let d = 0; d < 90; d += 1) {
    const [a0, a1, b0, b1] = span((d * Math.PI) / 180, jump), area = (a1 - a0 + 1e-4) * (b1 - b0 + 1e-4);
    if (area < best * 0.985) { best = area; angle = (d * Math.PI) / 180; } // beda tipis: tetap sejajar bangunan
  }
  const [a0, a1, b0, b1] = span(angle, 1), c = Math.cos(angle), s = Math.sin(angle);
  let y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) { const y = pts[i * 3 + 1]; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const a = (a0 + a1) / 2, b = (b0 + b1) / 2;
  return { center: [a * c + b * s, (y0 + y1) / 2, -a * s + b * c], size: [a1 - a0, y1 - y0, b1 - b0], angle };
}

export type Span = { total: number; flat: number; rise: number };
/** Jarak dua titik dalam cm: lurus, mendatar, dan beda tinggi. `unit` = panjang 1 meter di model. */
export function measure(a: ArrayLike<number>, b: ArrayLike<number>, unit = 1): Span {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], k = 100 / unit;
  return { total: Math.hypot(dx, dy, dz) * k, flat: Math.hypot(dx, dz) * k, rise: Math.abs(dy) * k };
}
