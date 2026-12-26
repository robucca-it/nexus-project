// Mengubah gambar piksel (hasil AI) menjadi SVG berisi bentuk vektor, bukan piksel yang dibungkus SVG.
// Cocok untuk logo, ikon, dan ilustrasi berwarna rata; foto menjadi bergaya poster dan gradasi menjadi warna rata.
// Mesin: VTracer lewat @neplex/vectorizer, berjalan di server di luar thread utama. Tanpa AI, tanpa biaya.
import sharp from "sharp";
import { ColorMode, Hierarchical, PathSimplifyMode, vectorizeRaw } from "@neplex/vectorizer";
import { m } from "./i18n.ts";
import { queued } from "./markImage.ts";

export const MAX_SVG_SOURCE_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 60_000_000;
/** Sisi terpanjang yang dijiplak. */
const MAX_SIDE = 2048;
/** Sisi untuk menghitung kerumitan gambar lebih dulu. */
const PROBE_SIDE = 512;
/**
 * Batas perkiraan jumlah bentuk. Waktu, memori, dan ukuran berkas tumbuh bersama jumlah bentuk: foto rumit
 * 2048 px bisa berisi 85 ribu bentuk (45 detik, 700 MB memori, 40 MB), sedangkan server hanya punya 1 GB.
 */
const MAX_SHAPES = 12_000;

export class VectorizeError extends Error {}

const OPTIONS = {
  colorMode: ColorMode.Color, hierarchical: Hierarchical.Stacked, mode: PathSimplifyMode.Spline,
  filterSpeckle: 4, colorPrecision: 6, layerDifference: 16, cornerThreshold: 60, lengthThreshold: 4, maxIterations: 10, spliceThreshold: 45, pathPrecision: 1,
};

/** Sisi terpanjang supaya jumlah bentuk tetap di bawah batas; jumlahnya tumbuh kira-kira sebanding dengan luas. */
export const sideFor = (shapes: number, side: number): number =>
  Math.min(MAX_SIDE, Math.max(PROBE_SIDE, Math.floor(side * Math.sqrt(MAX_SHAPES / Math.max(1, shapes)))));

const countShapes = (svg: string) => svg.split("<path").length - 1;

/** SVG dari gambar JPG, PNG, WebP, atau GIF (bingkai pertama), dengan ukuran tampil sama seperti gambar asalnya. */
export const toSvg = (image: Uint8Array) => queued(() => convert(image));

async function convert(image: Uint8Array): Promise<string> {
  let pixels: Buffer, width: number, height: number;
  const small = (side: number) => sharp(pixels, { raw: { width: w, height: h, channels: 4 } }).resize(side, side, { fit: "inside", withoutEnlargement: true });
  let w = 0, h = 0;
  try {
    const meta = await sharp(image, { limitInputPixels: MAX_PIXELS }).metadata();
    width = meta.autoOrient.width;
    height = meta.autoOrient.height;
    // median membuang noda kompresi JPG di tepi bentuk, yang kalau tidak ikut dijiplak jadi serpihan.
    const { data, info } = await sharp(image, { limitInputPixels: MAX_PIXELS }).rotate().resize(MAX_SIDE, MAX_SIDE, { fit: "inside", withoutEnlargement: true })
      .toColourspace("srgb").ensureAlpha().median(3).raw().toBuffer({ resolveWithObject: true });
    [pixels, w, h] = [data, info.width, info.height];
  } catch (e) {
    throw new VectorizeError(m("Gambar ini tidak dapat dibaca atau resolusinya terlalu besar.", "This image could not be read, or its resolution is too large."), { cause: e });
  }
  const trace = async (side: number) => {
    const { data, info } = side >= Math.max(w, h) ? { data: pixels, info: { width: w, height: h } } : await small(side).raw().toBuffer({ resolveWithObject: true });
    return { svg: await vectorizeRaw(data, { width: info.width, height: info.height }, OPTIONS), side: Math.max(info.width, info.height), info };
  };
  let out = await trace(PROBE_SIDE);
  const side = Math.min(Math.max(w, h), sideFor(countShapes(out.svg), out.side));
  if (side > out.side) out = await trace(side);
  const { svg, info } = out;
  if (countShapes(svg) === 0) throw new VectorizeError(m("Tidak ada bentuk yang dapat dijadikan SVG pada gambar ini.", "This image has no shapes that can be turned into SVG."));
  // Mesin tidak menulis viewBox; tanpa itu SVG tidak ikut membesar di browser dan aplikasi desain.
  const body = svg.slice(svg.indexOf(">", svg.indexOf("<svg")) + 1);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${info.width} ${info.height}">${body}`;
}
