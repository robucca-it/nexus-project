// Ringkas PDF yang melebihi batas ukuran layanan AI: tiap halaman digambar ulang sebagai JPEG ke PDF baru.
//   node --expose-gc scripts/pdf-ringkas.mjs <masuk.pdf> <keluar.pdf> <maks halaman>
// Terukur untuk halaman hasil pindai 28 MB per halaman: memori sekitar 470 MB dan 2 detik per halaman.
// Dijalankan lib/docFiles.ts sebagai proses terpisah: bila memori server tidak cukup, hanya proses ini yang berhenti.
// Kode keluar: 0 berhasil, 3 terlalu banyak halaman (jumlahnya di stdout), selain itu PDF tidak terbaca.
import { createWriteStream } from "node:fs";
import { open, stat, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { createCanvas } from "@napi-rs/canvas";
import PDFDocument from "pdfkit";
import { PDFDataRangeTransport, VerbosityLevel, getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const [input, output, maxPages] = process.argv.slice(2);
/** Sisi terpanjang hasil dalam piksel: tulisan kecil masih terbaca, dan sama dengan batas gambar di prepareDocs. */
const LONG_SIDE = 2576;
/** pdf.js menyimpan semua bagian file yang sudah dibaca, jadi dokumen dibuka ulang setelah membaca sebanyak ini. */
const REOPEN_BYTES = 32 * 1024 * 1024;

// Bila memori habis, Linux menghentikan proses ini lebih dulu, bukan aplikasinya.
await writeFile("/proc/self/oom_score_adj", "1000").catch(() => {});

const file = await open(input, "r");
const { size } = await stat(input);

class DiskRange extends PDFDataRangeTransport {
  read = 0;
  constructor() {
    super(size, null);
  }
  requestDataRange(begin, end) {
    this.read += end - begin;
    const buf = new Uint8Array(end - begin);
    file.read(buf, 0, buf.length, begin).then(({ bytesRead }) => this.onDataRange(begin, buf.subarray(0, bytesRead)), () => process.exit(1));
  }
}

async function load() {
  const range = new DiskRange();
  const task = getDocument({ range, length: size, disableAutoFetch: true, disableStream: true, rangeChunkSize: 1024 * 1024, isEvalSupported: false, verbosity: VerbosityLevel.ERRORS });
  return { range, task, doc: await task.promise };
}

let src = await load();
const pages = src.doc.numPages;
if (pages > Number(maxPages)) {
  console.log(pages);
  process.exit(3);
}

const out = new PDFDocument({ autoFirstPage: false });
const sink = createWriteStream(output, { flags: "wx", mode: 0o600 });
out.pipe(sink);
for (let n = 1; n <= pages; n++) {
  if (src.range.read > REOPEN_BYTES) {
    await src.task.destroy();
    src = null;
    globalThis.gc?.();
    src = await load();
  }
  const page = await src.doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: LONG_SIDE / Math.max(base.width, base.height) });
  const canvas = createCanvas(Math.max(1, Math.round(viewport.width)), Math.max(1, Math.round(viewport.height)));
  await page.render({ canvas, viewport, background: "#fff" }).promise;
  page.cleanup();
  out.addPage({ size: [base.width, base.height], margin: 0 });
  out.image(await canvas.encode("jpeg", 82), 0, 0, { width: base.width, height: base.height });
  canvas.width = canvas.height = 0;
  if (sink.writableNeedDrain) await once(sink, "drain");
  globalThis.gc?.();
}
out.end();
await once(sink, "finish");
process.exit(0);
