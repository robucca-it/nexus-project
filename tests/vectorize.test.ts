import { test } from "node:test";
import assert from "./assertId.ts";
import sharp from "sharp";
import { sideFor, toSvg, VectorizeError } from "../lib/vectorize.ts";

const art = (w: number, h: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 400 200"><rect width="400" height="200" fill="#f6efe2"/><circle cx="100" cy="100" r="60" fill="#c8562b"/><rect x="240" y="50" width="100" height="100" fill="#1e3d34"/></svg>`);
const pixel = async (img: Buffer, x: number, y: number) => [...(await sharp(img).removeAlpha().extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer())];
const near = (a: number[], b: number[], tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);

test("svg: berisi bentuk vektor (bukan gambar piksel) yang sama rupanya dengan aslinya", async () => {
  const svg = await toSvg(await sharp(art(800, 400)).jpeg({ quality: 85 }).toBuffer());
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="800" height="400" viewBox="0 0 800 400">/);
  assert.ok(svg.trimEnd().endsWith("</svg>"));
  assert.doesNotMatch(svg, /<image|data:|<script/);
  const n = svg.split("<path").length - 1;
  assert.ok(n >= 3 && n < 40, `${n} bentuk`);
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  assert.ok(near(await pixel(png, 200, 200), [0xc8, 0x56, 0x2b]), "lingkaran");
  assert.ok(near(await pixel(png, 580, 200), [0x1e, 0x3d, 0x34]), "kotak");
  assert.ok(near(await pixel(png, 10, 10), [0xf6, 0xef, 0xe2]), "latar");
});

test("svg: gambar besar dijiplak lebih kecil tetapi ukuran tampilnya tetap; rotasi EXIF diterapkan", async () => {
  assert.match(await toSvg(await sharp(art(3000, 1500)).png().toBuffer()), /width="3000" height="1500" viewBox="0 0 2048 1024"/);
  assert.match(await toSvg(await sharp(art(800, 400)).withMetadata({ orientation: 6 }).jpeg().toBuffer()), /width="400" height="800" viewBox="0 0 400 800"/);
});

test("svg: latar transparan tetap transparan", async () => {
  const src = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><circle cx="150" cy="150" r="80" fill="#c8562b"/></svg>')).png().toBuffer();
  const { data } = await sharp(Buffer.from(await toSvg(src))).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(data[3], 0);
  assert.equal(data[(150 * 300 + 150) * 4 + 3], 255);
});

test("svg: gambar rumit dijiplak pada ukuran lebih kecil", () => {
  assert.equal(sideFor(100, 512), 2048, "sederhana: ukuran penuh");
  assert.equal(sideFor(0, 512), 2048);
  assert.equal(sideFor(3000, 512), 1024);
  assert.equal(sideFor(1_000_000, 512), 512, "tidak lebih kecil dari ukuran percobaan");
});

test("svg: berkas rusak dan gambar kosong ditolak dengan pesan, antreannya tetap jalan", async () => {
  await assert.rejects(toSvg(Buffer.from("bukan gambar")), VectorizeError);
  await assert.rejects(toSvg(await sharp({ create: { width: 50, height: 50, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer()), VectorizeError);
  assert.match(await toSvg(await sharp(art(80, 40)).png().toBuffer()), /<path/);
});
