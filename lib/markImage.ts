// Mengubah hanya bagian gambar yang ditandai. Model gambar (Seedream, Nano Banana) tidak menerima mask, jadi:
//   1. `prepareMarked`: model menerima gambar asli dan salinannya yang diberi cat di area tanda.
//   2. `applyMarked`: dari hasil model, hanya area tanda yang diambil lalu ditempel ke gambar asli.
// Langkah kedua yang menjamin objek lain tidak berubah, apa pun yang digambar model di luar tanda.
import sharp from "sharp";
import { m } from "./i18n.ts";
import { markSvg, MARK_SCALE, type Mark } from "./markShape.ts";
import { MediaError } from "./mediaProvider.ts";

/** Sisi terpanjang gambar yang dikirim ke model. */
const SEND_SIDE = 2048;
/** Sisi terpanjang hasil; gambar asal yang lebih besar dikecilkan (memori server 1 GB). */
const OUT_SIDE = 3000;
const MAX_PIXELS = 60_000_000;
/** Beda proporsi hasil terhadap yang diminta yang masih dianggap sejajar dengan gambar asli. */
const MAX_SKEW = 0.05;
const PAINT = "#ff00ff";

export type Frame = { ratio: string; width: number; height: number; left: number; top: number };

/**
 * Bingkai dengan rasio yang didukung model, sedekat mungkin dengan gambar aslinya. Sisi yang kurang diberi
 * tepi, bukan dipotong, supaya hasil model selalu sejajar dengan gambar asli.
 */
export function frameFor(width: number, height: number, ratios: readonly string[]): Frame {
  let best: Frame | null = null;
  for (const ratio of ratios) {
    const [a, b] = ratio.split(":").map(Number);
    const w = Math.max(width, Math.round((height * a) / b)), h = Math.max(height, Math.round((width * b) / a));
    if (!best || w * h < best.width * best.height) best = { ratio, width: w, height: h, left: Math.floor((w - width) / 2), top: Math.floor((h - height) / 2) };
  }
  return best!;
}

// Satu gambar besar butuh ratusan MB memori saat diolah, sedangkan server hanya punya 1 GB: kerjakan bergiliran.
let turn: Promise<unknown> = Promise.resolve();
function queued<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work, work);
  turn = mine.catch(() => undefined);
  return mine;
}

const open = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: MAX_PIXELS }).rotate();

async function sized(bytes: Uint8Array, side: number): Promise<{ data: Buffer; width: number; height: number }> {
  try {
    const { data, info } = await open(bytes).resize(side, side, { fit: "inside", withoutEnlargement: true }).toColourspace("srgb").png({ compressionLevel: 1 }).toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height };
  } catch (e) {
    throw new MediaError(m("Gambar ini tidak dapat dibaca atau resolusinya terlalu besar untuk ditandai.", "This image could not be read, or its resolution is too large to mark."), { cause: e });
  }
}

/** Dua gambar untuk model: asli dan salinan bertanda, dengan bingkai yang sama. */
export const prepareMarked = (original: Uint8Array, mark: Mark, ratios: readonly string[]) => queued(() => prepare(original, mark, ratios));

async function prepare(original: Uint8Array, mark: Mark, ratios: readonly string[]): Promise<{ base: Uint8Array; marked: Uint8Array; ratio: string }> {
  const o = await sized(original, SEND_SIDE);
  const f = frameFor(o.width, o.height, ratios);
  const paint = await sharp(Buffer.from(markSvg(mark, o.width, o.height, PAINT))).ensureAlpha().linear([1, 1, 1, 0.55], [0, 0, 0, 0]).png().toBuffer();
  const framed = (input: Buffer) =>
    sharp(input).flatten({ background: "#fff" })
      .extend({ left: f.left, right: f.width - o.width - f.left, top: f.top, bottom: f.height - o.height - f.top, extendWith: "copy" })
      .jpeg({ quality: 93, chromaSubsampling: "4:4:4" }).toBuffer();
  const [base, marked] = await Promise.all([framed(o.data), sharp(o.data).composite([{ input: paint }]).png({ compressionLevel: 1 }).toBuffer().then(framed)]);
  return { base, marked, ratio: f.ratio };
}

/**
 * Kepekatan tempelan per piksel: nol di luar tanda, penuh di dalamnya. Tanda dikaburkan lalu rentang
 * 128-248 diregangkan ke 0-255 (kabur sharp bisa berhenti di 251 pada bidang penuh), jadi peralihannya jatuh
 * di sisi dalam tepi; dibatasi oleh tandanya sendiri supaya sudut
 * cekung pun tidak meluber keluar.
 */
async function alphaOf(mark: Mark, width: number, height: number): Promise<Buffer> {
  const side = Math.min(width, height);
  const thinnest = (Math.min(...mark.map((s) => s.w)) * side) / MARK_SCALE;
  const gray = await sharp(Buffer.from(markSvg(mark, width, height, "#fff", "#000"))).removeAlpha().extractChannel(0).raw().toBuffer();
  const soft = await sharp(gray, { raw: { width, height, channels: 1 } }).blur(Math.max(0.3, Math.min(side * 0.005, thinnest / 6))).extractChannel(0).raw().toBuffer();
  for (let i = 0; i < gray.length; i++) gray[i] = Math.min(gray[i], Math.max(0, (soft[i] - 128) * 2.125));
  return gray;
}

/** Tempel area tanda dari hasil model ke gambar asli. Tepinya dihaluskan ke arah dalam, jadi di luar tanda tidak tersentuh. */
export const applyMarked = (original: Uint8Array, result: Uint8Array, mark: Mark, ratios: readonly string[]) => queued(() => apply(original, result, mark, ratios));

async function apply(original: Uint8Array, result: Uint8Array, mark: Mark, ratios: readonly string[]): Promise<Uint8Array> {
  const o = await sized(original, OUT_SIDE);
  const f = frameFor(o.width, o.height, ratios);
  const got = await open(result).metadata();
  const [gw, gh] = [got.autoOrient?.width ?? got.width, got.autoOrient?.height ?? got.height];
  if (Math.abs((gw * f.height) / (gh * f.width) - 1) > MAX_SKEW) {
    throw new MediaError(m("Hasil model tidak sejajar dengan gambar asli, sehingga tidak dapat ditempel. Biaya mungkin tetap dikenakan; coba lagi.", "The model's result does not line up with the original image, so it could not be merged. You may still be charged; try again."));
  }
  const patch = await open(result).removeAlpha().toColourspace("srgb").resize(f.width, f.height, { fit: "fill" }).png({ compressionLevel: 1 }).toBuffer();
  const alpha = await alphaOf(mark, o.width, o.height);
  const overlay = await sharp(patch).extract({ left: f.left, top: f.top, width: o.width, height: o.height })
    .joinChannel(alpha, { raw: { width: o.width, height: o.height, channels: 1 } }).png({ compressionLevel: 1 }).toBuffer();
  const out = sharp(o.data).composite([{ input: overlay }]);
  const jpeg = (await sharp(original).metadata()).format === "jpeg";
  return jpeg ? out.jpeg({ quality: 95, chromaSubsampling: "4:4:4" }).toBuffer() : out.png().toBuffer();
}
