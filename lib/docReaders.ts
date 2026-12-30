// Pembaca file brand selain PDF dan foto untuk "Isi dari dokumen": font, Office, teks, SVG, dan Photoshop.
// Layanan AI hanya menerima teks, PDF, dan gambar, jadi file ini diubah lebih dulu menjadi teks dan contoh gambar.
// Jenis dikenali dari isinya, bukan dari nama. File dibaca dari disk seperlunya, bukan dimuat utuh ke memori.
import { open, readFile, type FileHandle } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import * as fontkit from "fontkit";
import type { Font } from "fontkit";
import sharp, { type Sharp } from "sharp";

export type OtherKind = "font" | "word" | "slides" | "sheet" | "svg" | "psd" | "image" | "text";
export type JpegFile = { mime: "image/jpeg"; data: Buffer };
/** Isi file dalam bentuk yang bisa dibaca AI. `family` = keluarga font; satu contoh huruf cukup untuk satu keluarga. */
export type Reading = { text: string; images: JpegFile[]; cut: boolean; family?: { name: string; distance: number } };
export class UnreadableError extends Error {}

/** Teks satu file, kira-kira 15 ribu token. Selebihnya tidak dikirim. */
export const MAX_TEXT_CHARS = 50_000;
const MAX_OFFICE_IMAGES = 8;
const MAX_SMALL_BYTES = 60 * 1024 * 1024;
const MAX_ENTRY_BYTES = 40 * 1024 * 1024;
const IMAGE_SIDE = 1568;

async function readAt(h: FileHandle, at: number, length: number): Promise<Buffer> {
  const b = Buffer.alloc(length);
  const { bytesRead } = await h.read(b, 0, length, at);
  return b.subarray(0, bytesRead);
}

// ---------------------------------------------------------------- gambar

/** JPEG untuk AI. Gambar tembus pandang yang isinya putih (logo versi terang) diberi latar gelap supaya terlihat. */
export async function toJpeg(input: Buffer | string | Sharp, side = IMAGE_SIDE): Promise<Buffer> {
  const src = typeof input === "string" || Buffer.isBuffer(input) ? sharp(input, { sequentialRead: true }) : input;
  const { data, info } = await src.rotate().resize(side, side, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
  const on = (background: string) => sharp(data).flatten({ background });
  let bg = "#fff";
  if (info.channels === 4 || info.channels === 2) {
    const { channels } = await sharp(await on("#fff").toBuffer()).stats();
    if (channels.every((c) => c.min > 235)) bg = "#222";
  }
  return on(bg).jpeg({ quality: 85 }).toBuffer();
}

// ---------------------------------------------------------------- zip (Office)

type Zip = Map<string, () => Promise<Buffer>>;

/** Daftar isi zip dari direktori di akhir file. Isi tiap berkas baru dibaca saat diminta. */
async function readZip(h: FileHandle, size: number): Promise<Zip> {
  const tailAt = Math.max(0, size - 65_557);
  const tail = await readAt(h, tailAt, size - tailAt);
  const end = tail.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0 || end + 22 > tail.length) throw new UnreadableError();
  const dirSize = tail.readUInt32LE(end + 12), dirAt = tail.readUInt32LE(end + 16);
  if (dirSize > MAX_ENTRY_BYTES || dirAt + dirSize > size) throw new UnreadableError();
  const dir = await readAt(h, dirAt, dirSize);
  const zip: Zip = new Map();
  for (let p = 0; p + 46 <= dir.length && dir.readUInt32LE(p) === 0x02014b50;) {
    const method = dir.readUInt16LE(p + 10), packed = dir.readUInt32LE(p + 20), full = dir.readUInt32LE(p + 24), at = dir.readUInt32LE(p + 42);
    const n = dir.readUInt16LE(p + 28);
    const locked = (dir.readUInt16LE(p + 8) & 1) === 1;
    zip.set(dir.toString("utf8", p + 46, p + 46 + n), async () => {
      if (locked || packed > MAX_ENTRY_BYTES || full > MAX_ENTRY_BYTES || (method !== 0 && method !== 8)) throw new UnreadableError();
      const head = await readAt(h, at, 30);
      if (head.length < 30) throw new UnreadableError();
      const body = await readAt(h, at + 30 + head.readUInt16LE(26) + head.readUInt16LE(28), packed);
      return method === 0 ? body : inflateRawSync(body, { maxOutputLength: MAX_ENTRY_BYTES });
    });
    p += 46 + n + dir.readUInt16LE(p + 30) + dir.readUInt16LE(p + 32);
  }
  return zip;
}

const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export const unescapeXml = (s: string) => s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos));/gi, (all, d, x, n) => {
  if (n) return ENTITY[n.toLowerCase()];
  const c = d ? Number(d) : parseInt(x, 16);
  return c <= 0x10ffff ? String.fromCodePoint(c) : all;
});

/** Tulisan di XML Word (w:) atau PowerPoint (a:), satu baris per paragraf. */
function xmlText(xml: string, ns: "w" | "a"): string {
  let out = "";
  for (const t of xml.matchAll(new RegExp(`<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:(tab|br)\\b[^>]*/>|</${ns}:(p|tc)>`, "g"))) {
    if (t[1] !== undefined) out += unescapeXml(t[1]);
    else if (t[2]) out += t[2] === "tab" ? "\t" : "\n";
    else out += t[3] === "tc" ? "| " : "\n";
  }
  return out.replace(/\n\| /g, " | ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Warna dan font tema, dilewati bila masih bawaan Office karena bukan pilihan brand. */
function themeText(xml: string): string {
  const lines: string[] = [];
  const scheme = /<a:clrScheme name="([^"]*)">([\s\S]*?)<\/a:clrScheme>/.exec(xml);
  if (scheme && !/^office/i.test(scheme[1])) {
    const colors = [...scheme[2].matchAll(/<a:(dk1|lt1|dk2|lt2|accent[1-6])>\s*<a:(?:srgbClr val|sysClr [^>]*lastClr)="([0-9a-f]{6})"/gi)].map((c) => `${c[1]} #${c[2].toUpperCase()}`);
    if (colors.length) lines.push(`Warna tema: ${colors.join(", ")}`);
  }
  const fonts = /<a:fontScheme name="([^"]*)">([\s\S]*?)<\/a:fontScheme>/.exec(xml);
  if (fonts && !/^office/i.test(fonts[1])) {
    const face = (k: string) => new RegExp(`<a:${k}Font>\\s*<a:latin typeface="([^"]+)"`).exec(fonts[2])?.[1];
    const pair = [face("major") && `judul ${unescapeXml(face("major")!)}`, face("minor") && `isi ${unescapeXml(face("minor")!)}`].filter(Boolean);
    if (pair.length) lines.push(`Font tema: ${pair.join(", ")}`);
  }
  return lines.join("\n");
}

const byNumber = (a: string, b: string) => Number(/(\d+)\.xml/.exec(a)?.[1] ?? 0) - Number(/(\d+)\.xml/.exec(b)?.[1] ?? 0);

/** Gambar yang dipakai bagian-bagian ini, menurut urutan bagiannya. Yang formatnya tidak didukung dilewati. */
async function officeImages(zip: Zip, parts: string[]): Promise<JpegFile[]> {
  const names = new Set<string>();
  for (const part of parts) {
    const rels = await zip.get(part.replace(/([^/]+)$/, "_rels/$1.rels"))?.();
    for (const r of rels?.toString("utf8").matchAll(/Target="([^"]*media\/[^"/]+\.(?:png|jpe?g|gif|webp|tiff?|svg))"/gi) ?? []) names.add(`${part.split("/")[0]}/media/${r[1].split("/").pop()}`);
  }
  const images: JpegFile[] = [];
  for (const n of names) {
    if (images.length === MAX_OFFICE_IMAGES) break;
    try {
      const data = await zip.get(n)?.();
      if (data) images.push({ mime: "image/jpeg", data: await toJpeg(data) });
    } catch { /* gambar rusak: teksnya tetap berguna */ }
  }
  return images;
}

const textOf = async (zip: Zip, name: string) => (await zip.get(name)?.())?.toString("utf8") ?? "";

async function readWord(zip: Zip): Promise<Omit<Reading, "cut">> {
  const parts = [...[...zip.keys()].filter((n) => /^word\/header\d*\.xml$/.test(n)).sort(byNumber), "word/document.xml"];
  const text = [themeText(await textOf(zip, "word/theme/theme1.xml")), xmlText(await textOf(zip, "word/document.xml"), "w")].filter(Boolean).join("\n\n");
  return { text, images: await officeImages(zip, parts) };
}

async function readSlides(zip: Zip): Promise<Omit<Reading, "cut">> {
  const list = (re: RegExp) => [...zip.keys()].filter((n) => re.test(n)).sort(byNumber);
  const slides = list(/^ppt\/slides\/slide\d+\.xml$/);
  const texts: string[] = [themeText(await textOf(zip, "ppt/theme/theme1.xml"))];
  let size = 0;
  for (const [i, s] of slides.entries()) {
    if (size > MAX_TEXT_CHARS) break;
    const t = xmlText(await textOf(zip, s), "a");
    size += t.length;
    if (t) texts.push(`Slide ${i + 1}:\n${t}`);
  }
  // Master dan layout lebih dulu: di situlah logo dan elemen tetap brand.
  return { text: texts.filter(Boolean).join("\n\n"), images: await officeImages(zip, [...list(/^ppt\/slideMasters\/slideMaster\d+\.xml$/), ...list(/^ppt\/slideLayouts\/slideLayout\d+\.xml$/), ...slides]) };
}

async function readSheet(zip: Zip): Promise<Omit<Reading, "cut">> {
  const runs = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => unescapeXml(t[1])).join("");
  const shared = [...(await textOf(zip, "xl/sharedStrings.xml")).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((s) => runs(s[1]));
  const names = [...(await textOf(zip, "xl/workbook.xml")).matchAll(/<sheet\s[^>]*?name="([^"]*)"/g)].map((s) => unescapeXml(s[1]));
  const out: string[] = [];
  let size = 0;
  for (const [i, n] of [...zip.keys()].filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/.test(k)).sort(byNumber).entries()) {
    out.push(`Lembar ${names[i] ?? i + 1}:`);
    for (const row of (await textOf(zip, n)).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (size > MAX_TEXT_CHARS) break;
      const cells = [...row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, attr, body = ""]) => {
        if (/t="inlineStr"/.test(attr)) return runs(body);
        const v = /<v>([^<]*)<\/v>/.exec(body)?.[1] ?? "";
        return /t="s"/.test(attr) ? shared[Number(v)] ?? "" : unescapeXml(v);
      });
      const line = cells.join(" | ").replace(/( \| )+$/, "");
      if (line.replace(/[ |]/g, "")) { out.push(line); size += line.length; }
    }
  }
  return { text: size ? out.join("\n") : "", images: [] };
}

// ---------------------------------------------------------------- font

const WEIGHTS: Record<number, string> = { 100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold", 700: "Bold", 800: "ExtraBold", 900: "Black" };

/** Contoh huruf: nama font, abjad, angka, dan satu kalimat, digambar dengan font itu sendiri. */
async function specimen(f: Font, title: string): Promise<JpegFile[]> {
  const W = 1400, PAD = 60;
  let y = PAD, body = "";
  const row = (s: string, size: number) => {
    const chars = [...s].filter((c) => c === " " || f.hasGlyphForCodePoint(c.codePointAt(0)!)).join("").trim();
    if (!chars) return;
    const run = f.layout(chars);
    const k = Math.min(size / f.unitsPerEm, (W - 2 * PAD) / (run.advanceWidth || 1));
    y += size;
    let x = 0;
    run.glyphs.forEach((g, i) => {
      const d = g.path.toSVG();
      const { xOffset, yOffset, xAdvance } = run.positions[i];
      if (d) body += `<path transform="translate(${(PAD + (x + xOffset) * k).toFixed(2)} ${(y - yOffset * k).toFixed(2)}) scale(${k.toFixed(6)} ${(-k).toFixed(6)})" d="${d}"/>`;
      x += xAdvance;
    });
    y += size * 0.45;
  };
  row(title, 110);
  row("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 72);
  row("abcdefghijklmnopqrstuvwxyz", 72);
  row("0123456789 &@#%?!.,:;()", 72);
  row("Ruang yang tumbuh bersama cerita Anda", 60);
  if (!body) return [];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Math.ceil(y + PAD)}"><rect width="100%" height="100%" fill="#fff"/><g fill="#111">${body}</g></svg>`;
  return [{ mime: "image/jpeg", data: await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer() }];
}

async function readFont(path: string): Promise<Omit<Reading, "cut">> {
  const opened = fontkit.create(await readFile(path));
  const f = ("fonts" in opened ? opened.fonts[0] : opened) as Font;
  // Tabel nama dan OS/2 tidak ada di tipe fontkit.
  const raw = f as unknown as { name?: { records?: Record<string, Record<string, string> | undefined> }; "OS/2"?: { usWeightClass?: number } };
  const rec = (k: string) => {
    const r = raw.name?.records?.[k];
    const v = r && typeof r === "object" ? r.en ?? Object.values(r)[0] : undefined;
    return typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  };
  const family = rec("preferredFamily") || f.familyName || f.postscriptName || "";
  const style = rec("preferredSubfamily") || f.subfamilyName || "";
  const weight = raw["OS/2"]?.usWeightClass ?? 400;
  const axes = Object.entries(f.variationAxes ?? {}).map(([k, a]) => `${k} ${a?.min}-${a?.max}`);
  const lines = [
    "File font.",
    `Keluarga: ${family}`,
    `Gaya: ${style}`,
    `Ketebalan: ${weight}${WEIGHTS[weight] ? ` (${WEIGHTS[weight]})` : ""}`,
    f.italicAngle ? "Miring: ya" : "",
    axes.length ? `Font variabel: ${axes.join(", ")}` : "",
    rec("designer") && `Perancang: ${rec("designer")}`,
    rec("manufacturer") && `Pembuat: ${rec("manufacturer")}`,
    rec("license") && `Lisensi: ${rec("license")}`,
  ];
  return { text: lines.filter(Boolean).join("\n"), images: await specimen(f, `${family} ${style}`), family: { name: family, distance: Math.abs(weight - 400) + (f.italicAngle ? 50 : 0) } };
}

// ---------------------------------------------------------------- SVG, Photoshop, teks

async function readSvg(path: string): Promise<Omit<Reading, "cut">> {
  const data = await readFile(path);
  const xml = data.toString("utf8");
  const colors = [...new Set([...xml.matchAll(/#(?:[0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\([\d\s.,%]+\)/gi)].map((c) => c[0].toUpperCase()))].slice(0, 40);
  const fonts = [...new Set([...xml.matchAll(/font-family\s*[:=]\s*["']?([^;"'<>}]+)/gi)].map((c) => unescapeXml(c[1]).trim()))].slice(0, 10);
  const words = [...xml.matchAll(/<(?:text|tspan)\b[^>]*>([^<]+)</g)].map((t) => unescapeXml(t[1]).trim()).filter(Boolean).join(" ");
  const { width = 1000, height = 1000 } = await sharp(data).metadata();
  const density = Math.min(20_000, Math.max(1, (72 * IMAGE_SIDE) / Math.max(width, height)));
  const text = ["Gambar vektor SVG.", colors.length && `Kode warna di dalam file: ${colors.join(", ")}`, fonts.length && `Font di dalam file: ${fonts.join(", ")}`, words && `Tulisan: ${words}`].filter(Boolean).join("\n");
  return { text, images: [{ mime: "image/jpeg", data: await toJpeg(sharp(data, { density })) }] };
}

/**
 * Gambar gabungan yang disimpan Photoshop di akhir file PSD/PSB, dibaca baris demi baris. Baris dan kolom dilompati
 * bila gambarnya jauh lebih besar dari yang bisa dipakai AI, jadi memorinya kecil walau filenya ratusan MB.
 */
async function readPsd(h: FileHandle): Promise<Omit<Reading, "cut">> {
  const head = await readAt(h, 0, 26);
  const big = head.readUInt16BE(4) === 2;
  const channels = head.readUInt16BE(12), height = head.readUInt32BE(14), width = head.readUInt32BE(18), depth = head.readUInt16BE(22), mode = head.readUInt16BE(24);
  const used = mode === 1 ? 1 : mode === 3 ? 3 : mode === 4 ? 4 : 0;
  if ((depth !== 8 && depth !== 16) || !used || channels < used || !width || !height || width > 300_000 || height > 300_000) throw new UnreadableError();
  let at = 26;
  at += 4 + (await readAt(h, at, 4)).readUInt32BE(0); // warna
  at += 4 + (await readAt(h, at, 4)).readUInt32BE(0); // sumber daya
  at += big ? 8 + Number((await readAt(h, at, 8)).readBigUInt64BE(0)) : 4 + (await readAt(h, at, 4)).readUInt32BE(0); // layer
  const packed = (await readAt(h, at, 2)).readUInt16BE(0);
  at += 2;
  if (packed > 1) throw new UnreadableError();
  const bytes = depth / 8, rowBytes = width * bytes; // 16 bit: byte pertama tiap nilai sudah cukup
  const step = Math.max(1, Math.floor(Math.max(width, height) / 2576));
  const w = Math.ceil(width / step), rows = Math.ceil(height / step);
  const pixels = Buffer.alloc(w * rows * used);

  let rowAt = (c: number, y: number): [number, number] => [at + (c * height + y) * rowBytes, rowBytes];
  if (packed === 1) {
    const n = big ? 4 : 2;
    const table = await readAt(h, at, channels * height * n);
    if (table.length < channels * height * n) throw new UnreadableError();
    const sizes = (i: number) => (big ? table.readUInt32BE(i * 4) : table.readUInt16BE(i * 2));
    const starts = new Float64Array(channels * height + 1);
    starts[0] = at + table.length;
    for (let i = 0; i < channels * height; i++) starts[i + 1] = starts[i] + sizes(i);
    rowAt = (c, y) => [starts[c * height + y], sizes(c * height + y)];
  }
  const line = Buffer.alloc(rowBytes);
  for (let c = 0; c < used; c++) for (let r = 0; r < rows; r++) {
    const src = await readAt(h, ...rowAt(c, r * step));
    if (packed === 1) {
      // PackBits: n < 128 = n+1 byte apa adanya; n > 128 = satu byte diulang 257-n kali.
      for (let i = 0, o = 0; i < src.length && o < rowBytes;) {
        const n = src[i++];
        if (n < 128) { src.copy(line, o, i, i + n + 1); i += n + 1; o += n + 1; }
        else if (n > 128) { line.fill(src[i++], o, Math.min(rowBytes, o + 257 - n)); o += 257 - n; }
      }
    } else src.copy(line);
    for (let x = 0; x < w; x++) pixels[(r * w + x) * used + c] = line[x * step * bytes];
  }
  let rgb = pixels;
  if (used === 4) {
    // CMYK Photoshop tersimpan terbalik (255 = tanpa tinta).
    rgb = Buffer.alloc(w * rows * 3);
    for (let i = 0; i < w * rows; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = Math.round((pixels[i * 4 + c] * pixels[i * 4 + 3]) / 255);
  }
  const image = sharp(rgb, { raw: { width: w, height: rows, channels: used === 1 ? 1 : 3 } });
  return { text: `File Photoshop, ${width} x ${height} piksel.`, images: [{ mime: "image/jpeg", data: await toJpeg(image) }] };
}

async function readText(h: FileHandle): Promise<Omit<Reading, "cut">> {
  const data = await readAt(h, 0, MAX_TEXT_CHARS * 4);
  const utf16 = data[0] === 0xff && data[1] === 0xfe;
  return { text: data.toString(utf16 ? "utf16le" : "utf8").replace(/^\uFEFF/, "").trim(), images: [] };
}

// ---------------------------------------------------------------- pengenalan jenis

const FONT_HEADS = new Set(["\x00\x01\x00\x00", "OTTO", "true", "ttcf", "wOFF", "wOF2"]);

/** Jenis file dari isinya; null = tidak bisa dibaca. PDF, JPG, PNG, dan WebP sudah dikenali pemanggil (sniffBrief). */
export async function sniffOther(path: string, size: number): Promise<OtherKind | null> {
  const h = await open(path, "r");
  try {
    const head = await readAt(h, 0, Math.min(size, 4096));
    const four = head.toString("latin1", 0, 4);
    if (FONT_HEADS.has(four)) return size <= MAX_SMALL_BYTES ? "font" : null;
    if (four === "8BPS") return "psd";
    if (four === "GIF8" || four === "II*\0" || four === "MM\0*" || head.toString("latin1", 4, 12) === "ftypavif") return "image";
    if (four === "PK\x03\x04") {
      const names = await readZip(h, size).catch(() => null);
      return names?.has("word/document.xml") ? "word" : names?.has("ppt/presentation.xml") ? "slides" : names?.has("xl/workbook.xml") ? "sheet" : null;
    }
    if (head[0] === 0xff && head[1] === 0xfe) return "text";
    if (head.includes(0) || head.toString("latin1").startsWith("%!PS") || head.toString("latin1").startsWith("{\\rtf")) return null;
    if (/<svg[\s>]/i.test(head.toString("utf8"))) return size <= MAX_SMALL_BYTES ? "svg" : null;
    // Potongan 4 KB bisa memotong satu huruf di ujungnya, jadi galat di beberapa byte terakhir diabaikan.
    const bad = head.toString("utf8").indexOf("\uFFFD");
    return head.length > 0 && (bad < 0 || Buffer.byteLength(head.toString("utf8").slice(0, bad)) >= head.length - 4) ? "text" : null;
  } finally {
    await h.close();
  }
}

export async function readOther(path: string, size: number, kind: OtherKind): Promise<Reading> {
  const h = await open(path, "r");
  try {
    const r = await (async (): Promise<Omit<Reading, "cut">> => {
      switch (kind) {
        case "font": return readFont(path);
        case "word": return readWord(await readZip(h, size));
        case "slides": return readSlides(await readZip(h, size));
        case "sheet": return readSheet(await readZip(h, size));
        case "svg": return readSvg(path);
        case "psd": return readPsd(h);
        case "image": return { text: "", images: [{ mime: "image/jpeg", data: await toJpeg(path) }] };
        case "text": return readText(h);
      }
    })();
    if (!r.text && !r.images.length) throw new UnreadableError();
    const cut = r.text.length > MAX_TEXT_CHARS || (kind === "text" && size > MAX_TEXT_CHARS * 4);
    return { ...r, text: r.text.slice(0, MAX_TEXT_CHARS), cut };
  } finally {
    await h.close();
  }
}
