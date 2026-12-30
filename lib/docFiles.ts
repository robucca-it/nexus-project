// Dokumen besar untuk "Isi dari dokumen" (halaman brand). Browser mengirim file dalam potongan; tiap potongan
// ditulis ke folder sementara di disk server, bukan ke memori. Setelah kartu tersusun file dihapus. Bila AI gagal,
// file dibiarkan sebentar supaya bisa dicoba lagi tanpa mengunggah ulang, lalu disapu.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { chmod, mkdir, open, readFile, readdir, rm, stat, statfs, truncate } from "node:fs/promises";
import { constants as os, setPriority, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { inflateSync, constants } from "node:zlib";
import sharp from "sharp";
import { DOC_CHUNK_BYTES, MAX_BRIEF_FILE_BYTES, MAX_BRIEF_TOTAL_BYTES, MAX_DOC_BYTES, MAX_DOC_PAGES, pdfPagesHint, sniffBrief, type BriefFile, type ReadFile } from "./briefFiles.ts";
import { readOther, sniffOther, toJpeg } from "./docReaders.ts";
import { fmtBytes } from "./util.ts";
import { m } from "./i18n.ts";

export class DocError extends Error {}
/** Potongan sebelumnya tidak ada lagi di server (disapu, atau server baru dimulai ulang): unggah dari awal. */
export class DocGone extends DocError {}

export type Doc = { name: string; path: string; size: number };
type Owner = { userId: number; brandId: number };

const KEEP_MS = 2 * 60 * 60_000;
/** Ruang yang harus tetap kosong untuk database dan build. */
const RESERVE_BYTES = 1024 ** 3;

export const TOTAL_TOO_LARGE = m(`Total ukuran file melebihi batas (maksimal ${fmtBytes(MAX_DOC_BYTES)}).`, `Total file size exceeds the limit (maximum ${fmtBytes(MAX_DOC_BYTES)}).`);
const GONE = m("Unggahan sudah tidak tersedia. Coba lagi.", "The upload is no longer available. Try again.");
const INVALID = m("Permintaan tidak valid.", "Invalid request.");

export async function docDir(dir = join(tmpdir(), "narta-dokumen")): Promise<string> {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  return dir;
}

/** Nama berkas memuat pemilik dan brand, jadi id milik orang atau brand lain tidak akan ditemukan. */
function pathOf(dir: string, o: Owner, id: string): string {
  if (!/^[0-9a-f]{32}$/.test(id)) throw new DocGone(GONE);
  return join(dir, `${o.userId}-${o.brandId}-${id}`);
}

export const tempDoc = (dir: string) => join(dir, `tautan-${randomBytes(16).toString("hex")}`);

export async function sweepDocs(dir: string, now = Date.now()): Promise<void> {
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    const s = await stat(p).catch(() => null);
    if (s && now - s.mtimeMs > KEEP_MS) await rm(p, { force: true });
  }
}

export async function assertRoom(dir: string, bytes: number): Promise<void> {
  const fs = await statfs(dir);
  if (fs.bavail * fs.bsize < bytes + RESERVE_BYTES) throw new DocError(m("Ruang penyimpanan server tidak cukup untuk file ini. Hubungi admin.", "The server does not have enough storage for this file. Contact an admin."));
}

/**
 * Tulis satu potongan mulai byte `at`. id null = file baru. Aman diulang: potongan yang sama ditulis
 * ulang di tempat yang sama, jadi jawaban yang hilang di jalan tidak merusak file.
 */
export async function writeChunk(dir: string, o: Owner, c: { id: string | null; at: number; total: number }, body: ReadableStream<Uint8Array>): Promise<{ id: string; size: number }> {
  if (!Number.isSafeInteger(c.at) || !Number.isSafeInteger(c.total) || c.at < 0 || c.total <= 0 || c.at >= c.total || (c.id === null) !== (c.at === 0)) throw new DocError(INVALID);
  if (c.total > MAX_DOC_BYTES) throw new DocError(TOTAL_TOO_LARGE);
  const id = c.id ?? randomBytes(16).toString("hex");
  const path = pathOf(dir, o, id);
  if (c.id === null) {
    await sweepDocs(dir);
    await assertRoom(dir, c.total);
  } else {
    const s = await stat(path).catch(() => null);
    if (!s || s.size < c.at) throw new DocGone(GONE);
    if (s.size > c.at) await truncate(path, c.at);
  }
  const room = Math.min(DOC_CHUNK_BYTES, c.total - c.at);
  let got = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      got += chunk.length;
      done(got > room ? new DocError(INVALID) : null, chunk);
    },
  });
  await pipeline(Readable.fromWeb(body as import("node:stream/web").ReadableStream), limit, createWriteStream(path, { flags: c.id === null ? "wx" : "a", mode: 0o600 }));
  return { id, size: c.at + got };
}

/** File yang sudah lengkap terunggah. */
export async function findDoc(dir: string, o: Owner, f: { id: string; name: string; size: number }): Promise<Doc> {
  const path = pathOf(dir, o, f.id);
  const s = await stat(path).catch(() => null);
  if (!s || s.size !== f.size) throw new DocGone(GONE);
  return { name: f.name, path, size: s.size };
}

async function* slices(path: string, size: number, overlap: number): AsyncGenerator<{ at: number; data: Buffer }> {
  const h = await open(path, "r");
  try {
    const step = 1024 * 1024;
    for (let at = 0; at < size; at += step) {
      const data = Buffer.alloc(Math.min(step + overlap, size - at));
      const { bytesRead } = await h.read(data, 0, data.length, at);
      yield { at, data: data.subarray(0, bytesRead) };
    }
  } finally {
    await h.close();
  }
}

/**
 * Jumlah halaman PDF, dibaca sepotong demi sepotong. PDF 1.5 ke atas biasanya menyimpan daftar halamannya di
 * dalam object stream terkompresi, jadi bagian itu dibuka juga. null = tidak terbaca.
 */
export async function pdfPages(path: string, size: number): Promise<number | null> {
  let tree: number | null = null, pages = 0;
  const packed: number[] = [];
  const look = (b: Buffer) => {
    const n = pdfPagesHint(b);
    if (n !== null) tree = Math.max(tree ?? 0, n);
  };
  const leaves = (s: string, until: number) => {
    for (const x of s.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)) if (x.index < until) pages++;
  };
  const step = 1024 * 1024;
  for await (const { at, data } of slices(path, size, 1024)) {
    look(data);
    const s = data.toString("latin1");
    leaves(s, step);
    for (const x of s.matchAll(/\/ObjStm\b/g)) if (x.index < step) packed.push(at + x.index);
  }
  const h = await open(path, "r");
  try {
    for (const at of packed) {
      const buf = Buffer.alloc(Math.min(step, size - at));
      await h.read(buf, 0, buf.length, at);
      const start = /stream\r?\n/.exec(buf.toString("latin1", 0, 2048));
      if (!start) continue;
      try {
        const out = inflateSync(buf.subarray(start.index + start[0].length), { finishFlush: constants.Z_SYNC_FLUSH, maxOutputLength: 16 * step });
        look(out);
        leaves(out.toString("latin1"), Infinity);
      } catch { /* terenkripsi atau memakai filter lain: lewati */ }
    }
  } finally {
    await h.close();
  }
  return tree ?? (pages || null);
}

const headOf = async (path: string) => {
  const h = await open(path, "r");
  try {
    const b = Buffer.alloc(12);
    await h.read(b, 0, 12, 0);
    return b;
  } finally {
    await h.close();
  }
};

const tooManyPages = (n: number) => new DocError(m(`PDF berisi ${n} halaman. Batasnya ${MAX_DOC_PAGES} halaman sekali kirim; kirim bagian yang relevan saja.`, `The PDFs have ${n} pages. The limit is ${MAX_DOC_PAGES} per submission; send only the relevant section.`));

const CONDENSE_TIMEOUT_MS = 30 * 60_000;
let condensing: Promise<unknown> = Promise.resolve();

/**
 * PDF di atas batas Files API: gambar ulang tiap halamannya ke PDF baru yang jauh lebih kecil di `dest`.
 * Bekerja di proses terpisah dan bergiliran satu per satu karena memakai ratusan MB memori.
 */
export function condensePdf(d: Doc, dest: string): Promise<Doc> {
  const job = condensing.then(() => condense(d, dest));
  condensing = job.catch(() => {});
  return job;
}

async function condense(d: Doc, dest: string): Promise<Doc> {
  const child = spawn(process.execPath, ["--expose-gc", "--max-semi-space-size=1", join(/*turbopackIgnore: true*/ process.cwd(), "scripts/pdf-ringkas.mjs"), d.path, dest, String(MAX_DOC_PAGES)], {
    // Proses ini membaca file dari luar, jadi kunci API di environment aplikasi tidak ikut.
    env: { NODE_ENV: process.env.NODE_ENV, PATH: process.env.PATH, MALLOC_ARENA_MAX: "2" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: CONDENSE_TIMEOUT_MS,
    killSignal: "SIGKILL",
  });
  if (child.pid) try { setPriority(child.pid, os.priority.PRIORITY_LOW); } catch { /* tetap jalan dengan prioritas biasa */ }
  let out = "", err = "";
  child.stdout.on("data", (c) => { out += c; });
  child.stderr.on("data", (c) => { err = (err + c).slice(-2000); });
  const code = await new Promise<number | null>((ok, fail) => child.on("error", fail).on("close", ok));
  if (code === 3) throw tooManyPages(Number(out));
  if (code !== 0) {
    console.error("[ringkas PDF]", code ?? child.signalCode, err);
    throw new DocError(m(`"${d.name}" tidak dapat diproses. File rusak, berpassword, atau terlalu berat; bagi menjadi beberapa file.`, `"${d.name}" could not be processed. The file is damaged, password-protected, or too heavy; split it into several files.`));
  }
  return { name: d.name, path: dest, size: (await stat(dest)).size };
}

/** Sisi terpanjang gambar untuk AI. Di atas 20 gambar diperkecil lagi: batas layanan lebih ketat dan memorinya terbatas. */
const IMAGE_SIDE = 2576, IMAGE_SIDE_MANY = 1568, MANY_IMAGES = 20;
/** Total teks satu kali kirim, kira-kira 60 ribu token. */
const MAX_TEXT_TOTAL = 200_000;

export type Prepared = {
  files: (BriefFile | ReadFile | (Doc & { mime: "application/pdf" }))[];
  /** Nama file yang tidak bisa dibaca, dan yang hanya dibaca bagian awalnya. */
  unread: string[];
  cut: string[];
};

/**
 * Siapkan untuk AI: file kecil dibaca ke memori, gambar besar diperkecil, PDF besar tetap di disk untuk Files API,
 * jenis lain diubah menjadi teks dan gambar. File yang tidak bisa dibaca dilewati selama ada yang lain.
 */
export async function prepareDocs(docs: Doc[]): Promise<Prepared> {
  if (docs.reduce((n, d) => n + d.size, 0) > MAX_DOC_BYTES) throw new DocError(TOTAL_TOO_LARGE);
  const kinds = [], unread: string[] = [], cut: string[] = [];
  let pages = 0;
  for (const d of docs) {
    const mime = sniffBrief(await headOf(d.path));
    const kind = mime ?? (await sniffOther(d.path, d.size));
    if (!kind) {
      unread.push(d.name);
      continue;
    }
    if (kind === "application/pdf") pages += (await pdfPages(d.path, d.size)) ?? 0;
    kinds.push({ d, kind });
  }
  if (pages > MAX_DOC_PAGES) throw tooManyPages(pages);
  const many = kinds.filter((k) => k.kind.startsWith("image")).length > MANY_IMAGES;
  const files: Prepared["files"] = [], families = new Map<string, { file: ReadFile; distance: number }>();
  let held = 0, chars = 0;
  for (const { d, kind } of kinds) {
    if (kind === "application/pdf") {
      if (d.size > MAX_BRIEF_FILE_BYTES || held + d.size > MAX_BRIEF_TOTAL_BYTES) files.push({ ...d, mime: kind });
      else {
        held += d.size;
        files.push({ name: d.name, mime: kind, data: await readFile(d.path) });
      }
      continue;
    }
    try {
      if (kind === "image/jpeg" || kind === "image/png" || kind === "image/webp") {
        const { width = 0, height = 0, hasAlpha } = await sharp(d.path).metadata();
        // Gambar tembus pandang selalu lewat toJpeg: logo putih tidak terlihat tanpa latar.
        if (!many && !hasAlpha && Math.max(width, height) <= IMAGE_SIDE && d.size <= MAX_BRIEF_FILE_BYTES && held + d.size <= MAX_BRIEF_TOTAL_BYTES) {
          held += d.size;
          files.push({ name: d.name, mime: kind, data: await readFile(d.path) });
        } else files.push({ name: d.name, mime: "image/jpeg", data: await toJpeg(d.path, many ? IMAGE_SIDE_MANY : IMAGE_SIDE) });
        continue;
      }
      const r = await readOther(d.path, d.size, kind);
      const text = r.text.slice(0, MAX_TEXT_TOTAL - chars);
      chars += text.length;
      if (r.cut || text.length < r.text.length) cut.push(d.name);
      const file: ReadFile = { name: d.name, text, images: r.images };
      files.push(file);
      if (r.family) {
        // Satu contoh huruf per keluarga, dari gaya yang paling dekat ke Regular.
        const best = families.get(r.family.name);
        if (best) (r.family.distance < best.distance ? best.file : file).images = [];
        if (!best || r.family.distance < best.distance) families.set(r.family.name, { file, distance: r.family.distance });
      }
    } catch (e) {
      console.error("[baca dokumen]", kind, e);
      unread.push(d.name);
    }
  }
  if (!files.length) {
    const names = unread.slice(0, 3).join(", ") + (unread.length > 3 ? ", …" : "");
    throw new DocError(m(`Tidak dapat dibaca: ${names}. File rusak atau jenisnya tidak didukung; simpan sebagai PDF atau PNG.`, `Could not be read: ${names}. The file is damaged or its type is not supported; save it as PDF or PNG.`));
  }
  return { files, unread, cut };
}
