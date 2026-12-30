import { after, test } from "node:test";
import assert from "./assertId.ts";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import sharp from "sharp";
import { prepareDocs } from "../lib/docFiles.ts";
import { MAX_TEXT_CHARS, readOther, sniffOther } from "../lib/docReaders.ts";

const root = mkdtempSync(join(tmpdir(), "narta-uji-jenis-"));
after(() => rmSync(root, { recursive: true, force: true }));
const doc = (name: string, data: Buffer) => {
  const path = join(root, name);
  writeFileSync(path, data);
  return { name, path, size: data.length };
};
const read = async (name: string, data: Buffer) => {
  const d = doc(name, data), kind = await sniffOther(d.path, d.size);
  return { kind, r: kind && (await readOther(d.path, d.size, kind)) };
};
const mean = async (b: Buffer) => (await sharp(b).stats()).channels.map((c) => Math.round(c.mean));

/** Zip kecil tanpa CRC (pembacanya tidak memeriksa). */
function zip(files: Record<string, string | Buffer>): Buffer {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, body] of Object.entries(files)) {
    const n = Buffer.from(name), raw = Buffer.from(body as string), packed = deflateRawSync(raw);
    const local = Buffer.alloc(30), entry = Buffer.alloc(46);
    local.write("PK\x03\x04", 0, "latin1"); local.writeUInt16LE(8, 8); local.writeUInt16LE(n.length, 26);
    entry.write("PK\x01\x02", 0, "latin1"); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(packed.length, 20); entry.writeUInt32LE(raw.length, 24); entry.writeUInt16LE(n.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, n, packed); dir.push(entry, n);
    at += 30 + n.length + packed.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1"); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}

const inter = (w: number) => readFileSync(join("node_modules/@fontsource/inter/files", `inter-latin-${w}-normal.woff2`));
test("font: nama, ketebalan, dan contoh huruf; satu contoh untuk satu keluarga", async () => {
  const { kind, r } = await read("Inter.woff2", inter(400));
  assert.equal(kind, "font");
  assert.match(r!.text, /Keluarga: Inter/);
  assert.match(r!.text, /Ketebalan: 400 \(Regular\)/);
  const [lum] = await mean(r!.images[0].data);
  assert.ok(lum > 150 && lum < 250, "ada huruf hitam di atas putih");
  const { files } = await prepareDocs([doc("InterRegular.woff2", inter(400)), doc("Rusak.ttf", Buffer.from("\x00\x01\x00\x00rusak", "latin1")), doc("Inter700.woff2", inter(700))]).then((x) => {
    assert.deepEqual(x.unread, ["Rusak.ttf"], "file rusak dilewati, bukan membatalkan semua");
    return x;
  });
  const bytes = files.map((f) => ("images" in f ? f.images.length : -1));
  assert.equal(bytes.length, 2);
  const families = files.map((f) => ("text" in f ? /Keluarga: (.*)/.exec(f.text)![1] : ""));
  assert.deepEqual(bytes, families[0] === families[1] ? [1, 0] : [1, 1]);
});

const theme = (name: string) => `<a:theme><a:clrScheme name="${name}"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:accent1><a:srgbClr val="1f3d2b"/></a:accent1></a:clrScheme><a:fontScheme name="${name}"><a:majorFont><a:latin typeface="Blauer Nue"/></a:majorFont><a:minorFont><a:latin typeface="Inter"/></a:minorFont></a:fontScheme></a:theme>`;
test("Word, PowerPoint, dan Excel: tulisan, warna tema, dan gambar", async () => {
  const white = await sharp({ create: { width: 80, height: 40, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } }).composite([{ input: { create: { width: 40, height: 20, channels: 4, background: "#fff" } } }]).png().toBuffer();
  const word = await read("a.docx", zip({
    "word/document.xml": `<w:p><w:r><w:t>Tone</w:t></w:r><w:r><w:t xml:space="preserve"> hangat &amp; jujur</w:t></w:r></w:p><w:p><w:r><w:t>Baris dua</w:t></w:r></w:p>`,
    "word/theme/theme1.xml": theme("Office Theme"),
  }));
  assert.deepEqual([word.kind, word.r!.text], ["word", "Tone hangat & jujur\nBaris dua"], "tema bawaan Office tidak dianggap warna brand");
  const deck = await read("b.pptx", zip({
    "ppt/presentation.xml": "<p/>", "ppt/theme/theme1.xml": theme("Kopi Senja"),
    "ppt/slides/slide10.xml": "<a:p><a:r><a:t>Akhir</a:t></a:r></a:p>", "ppt/slides/slide2.xml": "<a:p><a:r><a:t>Awal</a:t></a:r></a:p>",
    "ppt/slides/_rels/slide2.xml.rels": '<Relationship Target="../media/logo.png"/><Relationship Target="../media/rusak.png"/>', "ppt/media/logo.png": white, "ppt/media/rusak.png": "x",
  }));
  assert.equal(deck.r!.text, "Warna tema: dk1 #000000, accent1 #1F3D2B\nFont tema: judul Blauer Nue, isi Inter\n\nSlide 1:\nAwal\n\nSlide 2:\nAkhir");
  assert.equal(deck.r!.images.length, 1);
  assert.ok((await mean(deck.r!.images[0].data))[0] < 150, "logo putih diberi latar gelap");
  const sheet = await read("c.xlsx", zip({
    "xl/workbook.xml": '<sheet name="Warna &amp; font" sheetId="1"/>', "xl/sharedStrings.xml": "<si><t>Hijau</t></si><si><r><t>#1F</t></r><r><t>3D2B</t></r></si>",
    "xl/worksheets/sheet1.xml": '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" s="2"/><c r="C1" t="s"><v>1</v></c><c r="D1"><v>0.6</v></c></row><row r="2"><c r="A2"/></row>',
  }));
  assert.equal(sheet.r!.text, "Lembar Warna & font:\nHijau |  | #1F3D2B | 0.6");
  assert.equal((await read("d.zip", zip({ "apa.txt": "x" }))).kind, null);
});

test("SVG dan teks; jenis lain ditolak, teks panjang dipotong", async () => {
  const svg = await read("logo.svg", Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#1f3d2b"/><text>Senja</text></svg>'));
  assert.match(svg.r!.text, /#1F3D2B[\s\S]*Tulisan: Senja/);
  assert.equal((await sharp(svg.r!.images[0].data).metadata()).width, 1568);
  // Huruf dua byte tepat di batas pemeriksaan 4 KB.
  const long = await read("a.txt", Buffer.from("x" + "é".repeat(MAX_TEXT_CHARS)));
  assert.deepEqual([long.kind, long.r!.text.length, long.r!.cut], ["text", MAX_TEXT_CHARS, true]);
  for (const bad of ["%!PS-Adobe-3.0 EPSF", "{\\rtf1 a}", "\xd0\xcf\x11\xe0\xa1\xb1", "RIFF\0\0\0\0AVI ", ""]) assert.equal((await read("x.bin", Buffer.from(bad, "latin1"))).kind, null, bad);
});

test("Photoshop: gambar gabungan terbaca, dengan dan tanpa kompresi, RGB dan CMYK", async () => {
  const psd = (mode: number, values: number[], packed: boolean, depth = 8) => {
    const W = 40, H = 20, head = Buffer.alloc(26);
    head.write("8BPS", 0, "latin1"); head.writeUInt16BE(1, 4); head.writeUInt16BE(values.length, 12); head.writeUInt32BE(H, 14); head.writeUInt32BE(W, 18); head.writeUInt16BE(depth, 22); head.writeUInt16BE(mode, 24);
    const n = (W * depth) / 8, row = (v: number) => (packed ? Buffer.from([257 - (n - 10), v, 9, ...Array(10).fill(v)]) : Buffer.alloc(n, v));
    const rows = values.flatMap((v) => Array.from({ length: H }, () => row(v)));
    const table = Buffer.alloc(packed ? rows.length * 2 : 0);
    if (packed) rows.forEach((r, i) => table.writeUInt16BE(r.length, i * 2));
    return Buffer.concat([head, Buffer.alloc(4), Buffer.from([0, 0, 0, 2, 1, 1]), Buffer.alloc(4), Buffer.from([0, packed ? 1 : 0]), table, ...rows]);
  };
  const near = async (data: Buffer, want: number[]) => {
    const { kind, r } = await read("a.psd", data);
    assert.equal(kind, "psd");
    const got = await mean(r!.images[0].data);
    assert.ok(want.every((v, i) => Math.abs(v - got[i]) < 6), `${got}`);
  };
  await near(psd(3, [200, 60, 30], false), [200, 60, 30]);
  await near(psd(3, [200, 60, 30], true), [200, 60, 30]);
  await near(psd(3, [200, 60, 30], true, 16), [200, 60, 30]);
  await near(psd(4, [255, 128, 0, 255], true), [255, 128, 0]);
  await assert.rejects(read("lab.psd", psd(9, [1, 2, 3], false)));
});
