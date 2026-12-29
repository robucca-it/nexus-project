// Tata letak gambar 2D Sora: dari isian berukuran (lib/sketch.ts) ke garis dan tulisan dalam piksel.
// Dipakai kartu di web (lib/ui/SketchCards.tsx) dan PNG untuk WhatsApp/unduhan (lib/sketchPng.ts), jadi
// keduanya selalu sama. Murni hitungan: tanpa DOM, tanpa Node.
//
// Sumbu y isian mengarah ke atas. Bentuk mengikuti skala yang sama di kedua arah; ukuran tulisan tetap
// berapa pun perbesarannya, jadi memperbesar gambar memberi ruang bagi angka yang tadinya berdesakan.

export type Pt = [number, number];
export type Unit = "m" | "cm" | "mm";
/** data = tertulis di gambar/file/data aplikasi atau disebut pengguna; hitungan = dihitung dari data; dugaan = belum pasti. */
export type Origin = "data" | "hitungan" | "dugaan";
export type Tone = "biasa" | "redup" | "usulan" | "masalah";
export type Fill = "padat" | "arsir" | "kosong";
export type Side = "atas" | "bawah" | "kiri" | "kanan" | "dalam";
type Source = { asal: Origin; sumber: string };
export type SketchEl =
  | { jenis: "garis"; titik: Pt[]; gaya: "tebal" | "tipis" | "putus"; warna: Tone; panah?: boolean }
  | { jenis: "bidang"; titik: Pt[]; isian: Fill; warna: Tone; label?: string }
  | { jenis: "lingkaran"; pusat: Pt; jari: number; isian: Fill; warna: Tone; label?: string }
  | ({ jenis: "ukuran"; dari: Pt; ke: Pt; arah: "datar" | "tegak" | "searah"; sisi: Side; nilai: number } & Source)
  | { jenis: "kemiringan"; dari: Pt; ke: Pt }
  | ({ jenis: "teks"; di: Pt; teks: string; warna: Tone } & Partial<Source>);
export type SketchView = { nama: string; satuan: Unit; elemen: SketchEl[] };
export type SketchNote = { teks: string } & Source;
export type SketchSpec = { judul: string; tampak: SketchView[]; catatan: SketchNote[] };

export type Lang = "id" | "en";
/** Warna: tone elemen, atau peran tulisan (calc = hitungan, guess = dugaan, ink, muted). */
export type Ink = Tone | "ink" | "muted" | "calc" | "guess";
export type Info = { label: string; asal: Origin; sumber: string };
export type Shape =
  | { k: "path"; d: string; ink: Ink; w: number; dash?: boolean; fill?: Fill; soft?: boolean }
  | { k: "text"; x: number; y: number; /** Lebar tulisan. */ w: number; text: string; size: number; ink: Ink; rot?: number; info?: Info }
  /** Tulisan yang tidak muat diganti nomor; teksnya ada di `more`. */
  | { k: "dot"; x: number; y: number; n: number; ink: Ink; info: Info | null; text: string };
export type Layout = { width: number; height: number; shapes: Shape[]; more: { n: number; text: string; ink: Ink }[] };
export type Camera = { z: number; x: number; y: number };
/** Lebar tulisan dalam piksel pada ukuran huruf tertentu. */
export type Measure = (text: string, size: number) => number;

export const num = (n: number, lang: Lang, max = 2, min = 0) =>
  n.toLocaleString(lang === "en" ? "en-GB" : "id-ID", { maximumFractionDigits: max, minimumFractionDigits: min });
/** 3.5 m = "3,50 m"; sentimeter dan milimeter tanpa nol tambahan. */
export const sizeText = (n: number, unit: Unit, lang: Lang) => `${unit === "m" ? num(n, lang, 3, 2) : num(n, lang, 1)} ${unit}`;

export type Slope = { deg: number; run: number; pct: number };
export function slopeOf(a: Pt, b: Pt): Slope | null {
  const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
  return dx > 0 && dy > 0 ? { deg: (Math.atan2(dy, dx) * 180) / Math.PI, run: dx / dy, pct: (dy / dx) * 100 } : null;
}
export const slopeText = (s: Slope, lang: Lang) => `${num(s.deg, lang, 1)}° · 1:${num(s.run, lang, 1)} · ${num(s.pct, lang, 1)}%`;

/** Panjang yang tergambar menurut arah ukurannya. */
export function drawn(a: Pt, b: Pt, arah: "datar" | "tegak" | "searah"): number {
  const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
  return arah === "datar" ? dx : arah === "tegak" ? dy : Math.hypot(dx, dy);
}

export function bounds(els: SketchEl[]): { x0: number; y0: number; x1: number; y1: number } {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  const add = ([x, y]: Pt, r = 0) => { b.x0 = Math.min(b.x0, x - r); b.x1 = Math.max(b.x1, x + r); b.y0 = Math.min(b.y0, y - r); b.y1 = Math.max(b.y1, y + r); };
  for (const e of els) {
    if (e.jenis === "garis" || e.jenis === "bidang") e.titik.forEach((p) => add(p));
    else if (e.jenis === "lingkaran") add(e.pusat, e.jari);
    else if (e.jenis === "teks") add(e.di);
    else { add(e.dari); add(e.ke); }
  }
  return b;
}

const MARK: Record<Origin, string> = { data: "", hitungan: "= ", dugaan: "? " };
export const originInk = (o: Origin | undefined, base: Ink = "ink"): Ink => (o === "hitungan" ? "calc" : o === "dugaan" ? "guess" : base);
export const marked = (text: string, o: Origin | undefined) => `${o ? MARK[o] : ""}${text}`;

type Box = { x0: number; y0: number; x1: number; y1: number };
const hits = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** Ruas garis p-q melewati kotak? (potong per sumbu) */
function crosses(p: Pt, q: Pt, b: Box): boolean {
  let lo = 0, hi = 1;
  for (const [s, d, min, max] of [[p[0], q[0] - p[0], b.x0, b.x1], [p[1], q[1] - p[1], b.y0, b.y1]]) {
    if (d === 0) { if (s < min || s > max) return false; continue; }
    const t0 = (min - s) / d, t1 = (max - s) / d;
    lo = Math.max(lo, Math.min(t0, t1)); hi = Math.min(hi, Math.max(t0, t1));
  }
  return lo <= hi;
}
type Dim = Extract<SketchEl, { jenis: "ukuran" }>;
const FIRST = 18, STEP = 24, EDGE = 10;
const r1 = (n: number) => Math.round(n * 10) / 10;
/** Kepala panah di titik q, searah p ke q. */
const arrow = (p: Pt, q: Pt) => {
  const a = Math.atan2(q[1] - p[1], q[0] - p[0]), at = (t: number) => `${r1(q[0] - 10 * Math.cos(a + t))} ${r1(q[1] - 10 * Math.sin(a + t))}`;
  return `M${at(0.5)}L${r1(q[0])} ${r1(q[1])}L${at(-0.5)}`;
};
const seg = (x0: number, y0: number, x1: number, y1: number) => `M${r1(x0)} ${r1(y0)}L${r1(x1)} ${r1(y1)}`;

export function layoutView(v: SketchView, o: { width: number; maxHeight: number; size: number; measure: Measure; lang: Lang; camera?: Camera }): Layout {
  const { width, size, lang } = o;
  const cam = o.camera ?? { z: 1, x: 0, y: 0 };
  const b = bounds(v.elemen);
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  const dims = v.elemen.filter((e): e is Dim => e.jenis === "ukuran");
  const labelOf = (d: Dim) => marked(sizeText(d.nilai, v.satuan, lang), d.asal);
  const wide = (s: string) => o.measure(s, size);

  // Ukuran di luar gambar disusun berlapis per sisi: yang pendek di dalam, yang bertumpuk pindah ke lapis berikutnya.
  const outer = { atas: [] as Dim[], bawah: [] as Dim[], kiri: [] as Dim[], kanan: [] as Dim[] };
  for (const d of dims) if (d.sisi !== "dalam") outer[d.sisi].push(d);
  const pack = (list: Dim[], axis: 0 | 1, k: number) => {
    const levels: [number, number][][] = [];
    const at = new Map<Dim, number>();
    for (const d of [...list].sort((p, q) => p.nilai - q.nilai)) {
      const lo = Math.min(d.dari[axis], d.ke[axis]) * k, hi = Math.max(d.dari[axis], d.ke[axis]) * k, w = wide(labelOf(d));
      const span: [number, number] = hi - lo >= w + 8 ? [lo, hi] : [lo, hi + w + 14];
      let n = 0;
      while (levels[n]?.some(([p, q]) => span[0] < q - 0.5 && p < span[1] - 0.5)) n++;
      (levels[n] ??= []).push(span);
      at.set(d, n);
    }
    return { at, n: levels.length };
  };
  /** Ruang tambahan untuk angka yang lebih panjang dari garis ukurnya: ditulis sesudah ujungnya. */
  const spill = (list: Dim[], axis: 0 | 1, k: number) => list.reduce((most, d) => {
    const hi = Math.max(d.dari[axis], d.ke[axis]), w = wide(labelOf(d));
    return d.nilai * k >= w + 8 ? most : Math.max(most, w + 16 - ((axis ? b.y1 : b.x1) - hi) * k);
  }, 0);
  const room = (n: number) => (n ? FIRST + (n - 1) * STEP + size : EDGE);
  let fit = Math.min(width / (bw || 1), o.maxHeight / (bh || 1)), m = { l: EDGE, r: EDGE, t: EDGE, b: EDGE };
  // Banyaknya lapis bergantung skala dan sebaliknya; tiga putaran sudah tetap.
  for (let i = 0; i < 3; i++) {
    m = {
      l: room(pack(outer.kiri, 1, fit).n), r: Math.max(room(pack(outer.kanan, 1, fit).n), spill([...outer.atas, ...outer.bawah], 0, fit)),
      t: Math.max(room(pack(outer.atas, 0, fit).n), size + 8, spill([...outer.kiri, ...outer.kanan], 1, fit)), b: room(pack(outer.bawah, 0, fit).n),
    };
    fit = Math.max(1e-9, Math.min(Math.max(40, width - m.l - m.r) / (bw || 1e-9), Math.max(40, o.maxHeight - m.t - m.b) / (bh || 1e-9)));
  }
  const height = Math.round(Math.max(120, bh * fit + m.t + m.b));
  const k = fit * cam.z;
  const ox = (m.l + (width - m.l - m.r - bw * fit) / 2) * cam.z + cam.x, oy = (height - m.b - (height - m.t - m.b - bh * fit) / 2) * cam.z + cam.y;
  const P = ([x, y]: Pt): Pt => [ox + (x - b.x0) * k, oy - (y - b.y0) * k];

  const shapes: Shape[] = [], taken: Box[] = [], more: Layout["more"] = [];
  const texts: Shape[] = [];
  const line = (pts: Pt[], close = false) => pts.map(P).map(([x, y], i) => `${i ? "L" : "M"}${r1(x)} ${r1(y)}`).join("") + (close ? "Z" : "");
  type Free = { at: Pt; text: string; ink: Ink; info?: Info; lift: number; /** Nama bentuk boleh berada di atas garis. */ over?: boolean };
  const free: Free[] = [];
  // Nama bentuk di tengahnya, atau di atasnya bila bentuknya lebih kecil dari tulisannya.
  const name = (e: Extract<SketchEl, { jenis: "bidang" | "lingkaran" }>, text: string) => {
    const c = bounds([e]), h = (c.y1 - c.y0) * k, small = h < size + 8 || (c.x1 - c.x0) * k < wide(text) + 4;
    free.push({ at: P([(c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2]), text, ink: e.warna === "biasa" ? "ink" : e.warna, lift: small ? h / 2 + size : 0, over: true });
  };

  for (const e of v.elemen) {
    if (e.jenis === "garis") {
      const w = e.gaya === "tebal" ? 2.4 : 1.2;
      shapes.push({ k: "path", d: line(e.titik), ink: e.warna, w, dash: e.gaya === "putus" || undefined });
      if (e.panah) shapes.push({ k: "path", d: arrow(P(e.titik[e.titik.length - 2]), P(e.titik[e.titik.length - 1])), ink: e.warna, w: Math.max(w, 1.8) });
    }
    else if (e.jenis === "bidang") {
      shapes.push({ k: "path", d: line(e.titik, true), ink: e.warna, w: 1.4, fill: e.isian });
      if (e.label) name(e, e.label);
    } else if (e.jenis === "lingkaran") {
      const [x, y] = P(e.pusat), r = r1(e.jari * k);
      shapes.push({ k: "path", d: `M${r1(x - r)} ${r1(y)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`, ink: e.warna, w: 1.4, fill: e.isian });
      if (e.label) name(e, e.label);
    } else if (e.jenis === "teks") {
      const label = marked(e.teks, e.asal);
      free.push({ at: P(e.di), text: label, ink: originInk(e.asal, e.warna === "biasa" ? "ink" : e.warna), info: e.asal && { label: e.teks, asal: e.asal, sumber: e.sumber ?? "" }, lift: 0 });
    } else if (e.jenis === "kemiringan") {
      const s = slopeOf(e.dari, e.ke);
      if (!s) continue;
      const p = P(e.dari), q = P(e.ke), text = slopeText(s, lang);
      free.push({ at: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], text: marked(text, "hitungan"), ink: "calc", lift: size + 6,
        info: { label: text, asal: "hitungan", sumber: `${num(Math.abs(e.ke[1] - e.dari[1]), lang, 3)} : ${num(Math.abs(e.ke[0] - e.dari[0]), lang, 3)} ${v.satuan}` } });
    }
  }

  /** Garis yang tidak boleh tertutup tulisan bebas: bentuk dan garis ukurnya. */
  const strokes: [Pt, Pt][] = v.elemen.flatMap((e) => {
    if (e.jenis !== "garis" && e.jenis !== "bidang") return [];
    const pts = e.titik.map(P);
    return pts.slice(e.jenis === "garis" ? 1 : 0).map((q, i): [Pt, Pt] => [e.jenis === "garis" ? pts[i] : pts.at(i - 1)!, q]);
  });

  const tick = (x: number, y: number) => seg(x - 4, y + 4, x + 4, y - 4);
  const put = (x: number, y: number, text: string, ink: Ink, info: Info | undefined, rot = 0) => {
    const w = wide(text) + 6, h = size + 6, c = Math.abs(Math.cos((rot * Math.PI) / 180)), s = Math.abs(Math.sin((rot * Math.PI) / 180));
    const hw = (w * c + h * s) / 2, hh = (w * s + h * c) / 2;
    taken.push({ x0: x - hw, x1: x + hw, y0: y - hh, y1: y + hh });
    texts.push({ k: "text", x: r1(x), y: r1(y), w: r1(w - 6), text, size, ink, rot: rot ? r1(rot) : undefined, info });
  };
  const infoOf = (d: Dim): Info => ({ label: sizeText(d.nilai, v.satuan, lang), asal: d.asal, sumber: d.sumber });
  const [bx0, by1] = P([b.x0, b.y0]), [bx1, by0] = P([b.x1, b.y1]);
  for (const side of ["atas", "bawah", "kiri", "kanan"] as const) {
    const axis = side === "atas" || side === "bawah" ? 0 : 1;
    const { at } = pack(outer[side], axis, k);
    for (const d of outer[side]) {
      const away = FIRST + at.get(d)! * STEP, ink = originInk(d.asal), text = labelOf(d), w = wide(text);
      const p = P(d.dari), q = P(d.ke);
      if (axis === 0) {
        const y = side === "atas" ? by0 - away : by1 + away, dir = side === "atas" ? -1 : 1;
        const [l, r] = p[0] <= q[0] ? [p, q] : [q, p];
        shapes.push({ k: "path", d: [l, r].map(([x, py]) => seg(x, py + dir * 4, x, y + dir * 5)).join(""), ink: "muted", w: 0.8, soft: true });
        strokes.push([[l[0], y], [r[0], y]]);
        shapes.push({ k: "path", d: seg(l[0], y, r[0], y) + tick(l[0], y) + tick(r[0], y), ink, w: 1.2 });
        if (r[0] - l[0] >= w + 8) put((l[0] + r[0]) / 2, y, text, ink, infoOf(d));
        else put(r[0] + 10 + w / 2, y, text, ink, infoOf(d));
      } else {
        const x = side === "kiri" ? bx0 - away : bx1 + away, dir = side === "kiri" ? -1 : 1;
        const [lo, hi] = p[1] >= q[1] ? [p, q] : [q, p]; // lo = bawah layar
        shapes.push({ k: "path", d: [lo, hi].map(([px, y]) => seg(px + dir * 4, y, x + dir * 5, y)).join(""), ink: "muted", w: 0.8, soft: true });
        strokes.push([[x, lo[1]], [x, hi[1]]]);
        shapes.push({ k: "path", d: seg(x, lo[1], x, hi[1]) + tick(x, lo[1]) + tick(x, hi[1]), ink, w: 1.2 });
        if (lo[1] - hi[1] >= w + 8) put(x, (lo[1] + hi[1]) / 2, text, ink, infoOf(d), -90);
        else put(x, hi[1] - 10 - w / 2, text, ink, infoOf(d), -90);
      }
    }
  }
  for (const d of dims.filter((x) => x.sisi === "dalam")) {
    const p = P(d.dari), q0 = P(d.ke), ink = originInk(d.asal), text = labelOf(d);
    const q: Pt = d.arah === "datar" ? [q0[0], p[1]] : d.arah === "tegak" ? [p[0], q0[1]] : q0;
    strokes.push([p, q]);
    shapes.push({ k: "path", d: seg(...p, ...q) + tick(...p) + tick(...q), ink, w: 1.2 });
    const mid: Pt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let rot = (Math.atan2(q[1] - p[1], q[0] - p[0]) * 180) / Math.PI;
    if (rot >= 90) rot -= 180; else if (rot < -90) rot += 180;
    if (len >= wide(text) + 16) put(mid[0], mid[1], text, ink, infoOf(d), Math.abs(rot) < 0.5 ? 0 : rot);
    else free.push({ at: mid, text, ink, info: infoOf(d), lift: size });
  }

  // Tulisan bebas digeser ke tempat kosong terdekat; bila tidak ada, diganti nomor yang dijelaskan di bawah gambar.
  for (const f of free) {
    const w = wide(f.text) + 6, h = size + 6;
    const inside = cam.z === 1;
    let spot: Pt | null = null;
    // Tulisan tidak boleh menutup tulisan lain maupun garis: di layar sempit bentuknya justru hilang.
    search: for (const ring of [0, 1, 2, 3]) {
      for (const [dx, dy] of ring ? [[0, -1], [0, 1], [1, 0], [-1, 0], [1, -1], [-1, -1], [1, 1], [-1, 1]] : [[0, 0]]) {
        let x = f.at[0] + dx * ring * (w / 2 + 8) * 0.6, y = f.at[1] - f.lift + dy * ring * (h + 2);
        if (inside) { x = Math.min(width - w / 2 - 1, Math.max(w / 2 + 1, x)); y = Math.min(height - h / 2 - 1, Math.max(h / 2 + 1, y)); }
        const box = { x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2 };
        if (w <= width && !taken.some((t) => hits(t, box)) && !(!f.over && strokes.some(([p, q]) => crosses(p, q, box)))) { spot = [x, y]; break search; }
      }
    }
    if (spot) {
      const dist = Math.hypot(spot[0] - f.at[0], spot[1] - f.at[1]);
      if (dist > size * 2.2) shapes.push({ k: "path", d: seg(...f.at, spot[0], spot[1]), ink: "muted", w: 0.8, soft: true });
      put(spot[0], spot[1], f.text, f.ink, f.info);
    } else {
      const n = more.length + 1, R = size * 0.75;
      // Nomornya di tempat kosong terdekat, melingkar keluar dari titik yang dijelaskannya.
      let [x, y] = f.at;
      for (let i = 0; i < 60; i++) {
        const far = R * 0.35 * Math.sqrt(i) * 2, a = i * 2.4;
        x = f.at[0] + far * Math.cos(a); y = f.at[1] + far * Math.sin(a);
        if (inside) { x = Math.min(width - R, Math.max(R, x)); y = Math.min(height - R, Math.max(R, y)); }
        if (!taken.some((t) => hits(t, { x0: x - R, x1: x + R, y0: y - R, y1: y + R }))) break;
      }
      taken.push({ x0: x - R, x1: x + R, y0: y - R, y1: y + R });
      texts.push({ k: "dot", x: r1(x), y: r1(y), n, ink: f.ink, info: f.info ?? null, text: f.text });
      more.push({ n, text: f.text, ink: f.ink });
    }
  }
  return { width, height, shapes: [...shapes, ...texts], more };
}

/** Keterangan warna dan tanda yang benar-benar dipakai di gambar ini. */
export function legendOf(s: SketchSpec): { calc: boolean; guess: boolean; usulan: boolean; masalah: boolean } {
  const els = s.tampak.flatMap((v) => v.elemen);
  const has = (o: Origin) => els.some((e) => "asal" in e && e.asal === o) || s.catatan.some((c) => c.asal === o);
  const tone = (t: Tone) => els.some((e) => "warna" in e && e.warna === t);
  return { calc: has("hitungan") || els.some((e) => e.jenis === "kemiringan"), guess: has("dugaan"), usulan: tone("usulan"), masalah: tone("masalah") };
}
