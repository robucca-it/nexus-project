// Object storage S3-compatible untuk berkas proyek (rekomendasi: Cloudflare R2, bucket privat).
// Isi berkas tidak pernah lewat server app: browser mengunggah langsung ke bucket dengan URL
// bertanda tangan (presigned PUT) dan mengunduh lewat presigned GET berumur pendek.
// Server hanya menandatangani, memeriksa (HEAD), dan menghapus. Tidak bergantung pada Next.js
// supaya bisa diuji langsung.
import { AwsClient } from "aws4fetch";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { m } from "./i18n.ts";

export type StoreConfig = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region: string };

/** Header yang WAJIB dikirim browser persis sama saat memakai URL unggah (ikut ditandatangani). */
export type PutTarget = { url: string; headers: Record<string, string> };

export type ObjectStore = {
  /**
   * URL unggah untuk satu kunci. Terikat pada jenis berkas dan nama unduhan, dan hanya bisa
   * membuat objek baru (If-None-Match: *): URL yang sama tidak bisa menimpa objek yang sudah ada.
   */
  presignPut(key: string, o: { mime: string; filename: string }): Promise<PutTarget>;
  /**
   * URL unduh berumur pendek (bawaan beberapa menit). Nama unduhan mengikuti Content-Disposition yang
   * disimpan saat unggah. `expiresSec` lebih panjang hanya untuk media yang diputar bertahap (video).
   */
  presignGet(key: string, expiresSec?: number): Promise<string>;
  /** Ukuran objek, atau null bila belum ada. */
  head(key: string): Promise<{ size: number } | null>;
  /** Hapus objek. Kunci yang sudah tidak ada dianggap berhasil (aman diulang). */
  remove(key: string): Promise<void>;
  /**
   * Unggah dari server (bukan browser), menimpa objek lama dengan kunci yang sama. Hanya untuk
   * data kecil buatan app sendiri seperti backup database; berkas pengguna tetap lewat presignPut.
   */
  put(key: string, body: Uint8Array, o: { mime: string; filename: string }): Promise<void>;
  /** Seperti `put`, tetapi isi dialirkan dari berkas di disk (`size` byte) tanpa dimuat ke memori. */
  putFile(key: string, path: string, size: number, o: { mime: string; filename: string }): Promise<void>;
  /** Salin objek di dalam bucket tanpa melewati server; jenis berkas dan nama unduhannya ikut. false = asalnya tidak ada. */
  copy(from: string, to: string): Promise<boolean>;
  /** Isi objek, atau null bila tidak ada. Seluruh isi dimuat ke memori: hanya untuk objek kecil. */
  get(key: string): Promise<Uint8Array | null>;
  /**
   * Sepotong objek (`length` byte mulai `start`), atau null bila objeknya tidak ada. Untuk membaca
   * kepala berkas besar tanpa mengunduh semuanya; hasil bisa lebih pendek bila objeknya lebih pendek.
   */
  getRange(key: string, start: number, length: number): Promise<Uint8Array | null>;
};

const refused = (what: string) => m(`Penyimpanan file menolak permintaan (${what}).`, `File storage refused the request (${what}).`);
const unreachable = (what: string) => m(`Penyimpanan file tidak dapat dihubungi (${what}).`, `File storage could not be reached (${what}).`);

/** Gagal bicara dengan object storage (jaringan, kredensial, atau status tak terduga). */
export class StoreError extends Error {}

// Unggahan harus MULAI dalam waktu ini; berkas besar boleh selesai setelahnya.
const PUT_EXPIRES_SEC = 60 * 60;
const GET_EXPIRES_SEC = 5 * 60;
const TIMEOUT_MS = 15_000;
// Unggah/unduh isi dari server (backup database): beri waktu lebih panjang daripada HEAD/DELETE.
const TRANSFER_TIMEOUT_MS = 120_000;
/** Unggah berkas besar dari disk (model 3D sampai ratusan MB). */
const FILE_TIMEOUT_MS = 15 * 60_000;
// Kunci dibuat server (lib/files.ts): hanya karakter yang aman di path URL tanpa encoding.
// Titik tidak diizinkan supaya segmen ".." tidak bisa keluar dari bucket saat URL dinormalkan.
const KEY_RE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;
const BUCKET_RE = /^[A-Za-z0-9][A-Za-z0-9.-]*$/;

/** Konfigurasi dari env, atau null bila belum lengkap/valid (fitur berkas nonaktif). */
export function storeConfigFromEnv(env: Record<string, string | undefined> = process.env): StoreConfig | null {
  const endpoint = env.S3_ENDPOINT?.trim().replace(/\/+$/, "");
  const bucket = env.S3_BUCKET?.trim();
  const accessKeyId = env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY?.trim();
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
  if (!URL.canParse(endpoint) || !/^https?:$/.test(new URL(endpoint).protocol)) return null;
  if (!BUCKET_RE.test(bucket) || bucket.includes("..")) return null;
  return { endpoint, bucket, accessKeyId, secretAccessKey, region: env.S3_REGION?.trim() || "auto" };
}

/**
 * Header Content-Disposition (bawaan: unduhan): nama ASCII sebagai cadangan, nama asli di filename*
 * (RFC 6266/5987). Hasilnya ASCII murni tanpa spasi beruntun, aman untuk ditandatangani.
 */
export function contentDisposition(filename: string, type: "attachment" | "inline" = "attachment"): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, "_").replace(/ {2,}/g, " ");
  const utf8 = encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${type}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

export function createStore(cfg: StoreConfig): ObjectStore {
  // service dan region diisi eksplisit: tebakan otomatis aws4fetch hanya mengenal host AWS/R2.
  const client = new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: "s3", region: cfg.region, retries: 2 });

  // Path-style (endpoint/bucket/kunci): didukung R2 dan layanan S3-compatible lain.
  function urlOf(key: string): string {
    if (!KEY_RE.test(key)) throw new StoreError("Kunci objek tidak valid.");
    return `${cfg.endpoint}/${cfg.bucket}/${key}`;
  }

  async function presign(method: "GET" | "PUT", key: string, expiresSec: number, headers?: Record<string, string>): Promise<string> {
    const u = new URL(urlOf(key));
    u.searchParams.set("X-Amz-Expires", String(expiresSec));
    // allHeaders: tanpa ini aws4fetch tidak ikut menandatangani Content-Type.
    const signed = await client.sign(u.toString(), { method, headers, aws: { signQuery: true, allHeaders: true } });
    return signed.url;
  }

  async function call(method: "HEAD" | "DELETE" | "GET", key: string, init: { headers?: Record<string, string> } = {}): Promise<Response> {
    const timeout = method === "GET" ? TRANSFER_TIMEOUT_MS : TIMEOUT_MS;
    try {
      return await client.fetch(urlOf(key), { method, headers: init.headers, signal: AbortSignal.timeout(timeout) });
    } catch (e) {
      if (e instanceof StoreError) throw e;
      throw new StoreError(unreachable(method), { cause: e });
    }
  }

  return {
    async presignPut(key, o) {
      const headers = { "content-type": o.mime, "content-disposition": contentDisposition(o.filename), "if-none-match": "*" };
      return { url: await presign("PUT", key, PUT_EXPIRES_SEC, headers), headers };
    },
    presignGet: (key, expiresSec = GET_EXPIRES_SEC) => presign("GET", key, Math.min(Math.max(1, Math.floor(expiresSec)), 3600)),
    async head(key) {
      const r = await call("HEAD", key);
      if (r.status === 404) return null;
      if (!r.ok) throw new StoreError(refused(`HEAD ${r.status}`));
      const size = Number(r.headers.get("content-length") ?? NaN);
      if (!Number.isSafeInteger(size) || size < 0) throw new StoreError(m("Penyimpanan file tidak melaporkan ukuran objek.", "File storage did not report the object size."));
      return { size };
    },
    async remove(key) {
      const r = await call("DELETE", key);
      if (!r.ok && r.status !== 404) throw new StoreError(refused(`DELETE ${r.status}`));
    },
    async put(key, body, o) {
      // Ditandatangani dulu (tanpa isi: untuk S3 isi tidak ikut ditandatangani), lalu dikirim dengan isi
      // berupa byte, bukan lewat objek Request. Di dalam server Next.js, Request berisi dikirim sebagai
      // aliran tanpa Content-Length, dan PutObject menolak isi yang panjangnya tidak diketahui.
      let r: Response;
      try {
        const signed = await client.sign(urlOf(key), { method: "PUT", headers: { "content-type": o.mime, "content-disposition": contentDisposition(o.filename) } });
        r = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: body as BodyInit, signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
      } catch (e) {
        if (e instanceof StoreError) throw e;
        throw new StoreError(unreachable("PUT"), { cause: e });
      }
      if (!r.ok) throw new StoreError(refused(`PUT ${r.status}`));
    },
    async putFile(key, path, size, o) {
      // Content-Length diisi sendiri: tanpa itu aliran dikirim chunked dan PutObject menolaknya.
      let r: Response;
      try {
        const signed = await client.sign(urlOf(key), { method: "PUT", headers: { "content-type": o.mime, "content-disposition": contentDisposition(o.filename) } });
        const headers = new Headers(signed.headers);
        headers.set("content-length", String(size));
        const body = Readable.toWeb(createReadStream(path)) as ReadableStream;
        r = await fetch(signed.url, { method: "PUT", headers, body, duplex: "half", signal: AbortSignal.timeout(FILE_TIMEOUT_MS) } as RequestInit);
      } catch (e) {
        if (e instanceof StoreError) throw e;
        throw new StoreError(unreachable("PUT"), { cause: e });
      }
      if (!r.ok) throw new StoreError(refused(`PUT ${r.status}`));
    },
    async copy(from, to) {
      urlOf(from); // memeriksa bentuk kuncinya
      let r: Response, text: string;
      try {
        r = await client.fetch(urlOf(to), { method: "PUT", headers: { "x-amz-copy-source": `/${cfg.bucket}/${from}` }, signal: AbortSignal.timeout(TRANSFER_TIMEOUT_MS) });
        text = await r.text();
      } catch (e) {
        throw new StoreError(unreachable("COPY"), { cause: e });
      }
      if (r.status === 404) return false;
      // CopyObject bisa menjawab 200 dengan isi <Error> bila penyalinannya gagal di tengah jalan.
      if (!r.ok || /<Error[\s>]/.test(text)) throw new StoreError(refused(`COPY ${r.status}`));
      return true;
    },
    async get(key) {
      const r = await call("GET", key);
      if (r.status === 404) return null;
      if (!r.ok) throw new StoreError(refused(`GET ${r.status}`));
      try {
        return new Uint8Array(await r.arrayBuffer());
      } catch (e) {
        throw new StoreError(m("Unduhan dari penyimpanan file terputus.", "The download from file storage was interrupted."), { cause: e });
      }
    },
    async getRange(key, start, length) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || start < 0 || length <= 0) throw new StoreError("Rentang baca tidak valid.");
      const r = await call("GET", key, { headers: { range: `bytes=${start}-${start + length - 1}` } });
      if (r.status === 404) return null;
      // Hanya 206 yang diterima: jawaban 200 berarti Range diabaikan dan seluruh objek (bisa ratusan MB) sedang dikirim.
      if (r.status !== 206) {
        await r.body?.cancel().catch(() => {});
        throw new StoreError(refused(`GET ${r.status}`));
      }
      try {
        return new Uint8Array(await r.arrayBuffer());
      } catch (e) {
        throw new StoreError(m("Unduhan dari penyimpanan file terputus.", "The download from file storage was interrupted."), { cause: e });
      }
    },
  };
}

let cached: ObjectStore | null | undefined;

/** Object store dari env; null bila S3_* belum diisi (panel Berkas menampilkan "belum aktif"). */
export function objectStore(): ObjectStore | null {
  if (cached === undefined) {
    const cfg = storeConfigFromEnv();
    cached = cfg ? createStore(cfg) : null;
  }
  return cached;
}
