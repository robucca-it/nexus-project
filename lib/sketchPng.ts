// Gambar 2D Sora (lib/sketch.ts) sebagai PNG: foto di WhatsApp dan tombol Unduh di web.
// Tulisan diubah menjadi garis huruf lebih dulu, jadi hasilnya tidak bergantung pada font yang terpasang di server.
// PNG tidak bisa diketuk, jadi asal angka hitungan dan dugaan ditulis di bawah gambar.
import { readFileSync } from "node:fs";
import path from "node:path";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp from "sharp";
import { sourceLines } from "./sketch.ts";
import { layoutView, legendOf, marked, originInk, type Ink, type Lang, type Shape, type SketchSpec } from "./sketchLayout.ts";

const W = 960, PAD = 32, SCALE = 2, SIZE = 16;
const INK: Record<Ink, string> = { biasa: "#1d1d1f", ink: "#1d1d1f", redup: "#9a9aa0", muted: "#6e6e73", usulan: "#1d7a35", masalah: "#c4001a", calc: "#0060c0", guess: "#a85400" };

const fonts = new Map<number, Font>();
function font(weight: 400 | 600): Font {
  let f = fonts.get(weight);
  if (!f) {
    f = fontkit.create(readFileSync(path.join(/* turbopackIgnore: true */ process.cwd(), "node_modules/@fontsource/inter/files", `inter-latin-${weight}-normal.woff2`))) as Font;
    fonts.set(weight, f);
  }
  return f;
}
const widthOf = (s: string, size: number, weight: 400 | 600 = 400) => (font(weight).layout(s).advanceWidth * size) / font(weight).unitsPerEm;

/** Garis huruf satu baris; (0,0) = kiri garis dasar. */
function glyphs(s: string, size: number, weight: 400 | 600): string {
  const f = font(weight), k = size / f.unitsPerEm, run = f.layout(s);
  let x = 0, out = "";
  run.glyphs.forEach((g, i) => {
    const d = g.path.toSVG();
    if (d) out += `<path transform="translate(${(x * k).toFixed(2)} 0) scale(${k.toFixed(6)} ${(-k).toFixed(6)})" d="${d}"/>`;
    x += run.positions[i].xAdvance;
  });
  return out;
}
const textAt = (x: number, y: number, s: string, size: number, ink: string, weight: 400 | 600 = 400) => `<g transform="translate(${x} ${y})" fill="${ink}">${glyphs(s, size, weight)}</g>`;

function wrap(s: string, size: number, max: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const w of s.split(" ")) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && widthOf(next, size) > max) { lines.push(cur); cur = w; } else cur = next;
  }
  return cur ? [...lines, cur] : lines;
}

function shapeSvg(s: Shape): string {
  const c = INK[s.ink];
  if (s.k === "path") {
    const fill = s.fill === "padat" ? `fill="${c}" fill-opacity=".14"` : s.fill === "arsir" ? `fill="url(#h-${s.ink})"` : `fill="none"`;
    return `<path d="${s.d}" ${fill} stroke="${c}" stroke-width="${s.w}" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="7 5"` : ""}${s.soft ? ` stroke-opacity=".5"` : ""}/>`;
  }
  if (s.k === "dot") {
    const w = widthOf(String(s.n), 13, 600);
    return `<circle cx="${s.x}" cy="${s.y}" r="11" fill="${c}"/>${textAt(s.x - w / 2, s.y + 4.6, String(s.n), 13, "#fff", 600)}`;
  }
  const w = widthOf(s.text, s.size), g = glyphs(s.text, s.size, 400);
  // Tepi putih di belakang huruf supaya terbaca di atas garis.
  return `<g transform="translate(${s.x} ${s.y})${s.rot ? ` rotate(${s.rot})` : ""} translate(${(-w / 2).toFixed(2)} ${(s.size * 0.36).toFixed(2)})"><rect x="-3" y="${-s.size * 0.88}" width="${w + 6}" height="${s.size * 1.2}" fill="#fff" fill-opacity=".9"/><g fill="${c}">${g}</g></g>`;
}

const HATCH = (Object.keys(INK) as Ink[]).map((k) => `<pattern id="h-${k}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V8" stroke="${INK[k]}" stroke-width="1.2" stroke-opacity=".6"/></pattern>`).join("");

/** SVG lengkap (dipisah supaya bisa diuji tanpa membuat PNG). */
export function sketchSvg(spec: SketchSpec, lang: Lang = "id"): { svg: string; width: number; height: number } {
  const L = (id: string, en: string) => (lang === "en" ? en : id);
  let y = PAD, body = "";
  const row = (s: string, size: number, ink: string, weight: 400 | 600 = 400, gap = 6) => {
    for (const ln of weight === 600 ? [s] : wrap(s, size, W - 2 * PAD)) { y += size; body += textAt(PAD, y, ln, size, ink, weight); y += gap; }
  };
  for (const ln of wrap(spec.judul, 27, W - 2 * PAD)) row(ln, 26, INK.ink, 600);
  for (const v of spec.tampak) {
    y += 14;
    row(v.nama, 18, INK.muted, 600, 10);
    const l = layoutView(v, { width: W - 2 * PAD, maxHeight: 760, size: SIZE, measure: widthOf, lang });
    body += `<g transform="translate(${PAD} ${y})">${l.shapes.map(shapeSvg).join("")}</g>`;
    y += l.height + 8;
    for (const m of l.more) row(`${m.n}. ${m.text}`, 15, INK[m.ink]);
  }
  const g = legendOf(spec);
  const key = [
    g.calc && ([L("= hitungan", "= calculated"), "calc"] as const), g.guess && ([L("? dugaan, perlu dipastikan", "? assumption, to be confirmed"), "guess"] as const),
    g.usulan && ([L("Hijau: usulan", "Green: proposed"), "usulan"] as const), g.masalah && ([L("Merah: bermasalah", "Red: problem"), "masalah"] as const),
  ].filter((x) => x !== false);
  if (key.length) {
    y += 26;
    let x = PAD;
    for (const [s, ink] of key) { body += textAt(x, y, s, 15, INK[ink], 600); x += widthOf(s, 15, 600) + 26; }
    y += 6;
  }
  const notes = [...sourceLines(spec, lang).map((s) => ({ ...s, text: marked(s.text, s.asal) })), ...spec.catatan.map((c) => ({ asal: c.asal, text: marked(`${c.teks} (${c.sumber})`, c.asal) }))];
  if (notes.length) y += 8;
  for (const n of notes.slice(0, 20)) row(n.text, 15, INK[originInk(n.asal)]);
  const height = Math.ceil(y + PAD - 6);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W * SCALE}" height="${height * SCALE}" viewBox="0 0 ${W} ${height}"><defs>${HATCH}</defs><rect width="${W}" height="${height}" fill="#fff"/>${body}</svg>`, width: W * SCALE, height: height * SCALE };
}

export async function sketchPng(spec: SketchSpec, lang: Lang = "id"): Promise<Buffer> {
  return sharp(Buffer.from(sketchSvg(spec, lang).svg)).png({ compressionLevel: 9 }).toBuffer();
}
export const sketchName = (spec: SketchSpec) => `${spec.judul.replace(/[/\\:*?"<>|\s]+/g, " ").trim().slice(0, 120)}.png`;
