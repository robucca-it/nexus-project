// Unduh hasil generate dari CDN penyedia (Higgsfield, Tripo) ke memori dengan batas ukuran.
// Tanpa header Authorization: hasil ada di CDN, kunci tidak boleh ikut terkirim.
import { createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { MediaError, MediaRetry, TOO_LARGE, type Downloaded } from "./mediaProvider.ts";
import { m } from "./i18n.ts";

const DOWNLOAD_TIMEOUT_MS = 180_000;

/** `who` = nama penyedia untuk pesan galat. `allowed` = awalan tambahan selain https:// (server tiruan saat uji). */
async function open(fetchFn: typeof fetch, url: string, maxBytes: number, who: string, allowed: string | undefined, timeoutMs: number): Promise<Response> {
  if (!url.startsWith("https://") && !(allowed && url.startsWith(allowed))) throw new MediaError(m("Alamat hasil tidak valid.", "The result address is invalid."));
  let r: Response;
  try {
    r = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new MediaRetry(m(`Hasil dari ${who} gagal diunduh.`, `The result from ${who} could not be downloaded.`), { cause: e });
  }
  if (!r.ok) {
    await r.body?.cancel().catch(() => {});
    if (r.status >= 500 || r.status === 429) throw new MediaRetry(m(`Hasil gagal diunduh (${r.status}).`, `The result could not be downloaded (${r.status}).`));
    throw new MediaError(m(`Hasil di ${who} tidak dapat diunduh (${r.status}).`, `The result on ${who} could not be downloaded (${r.status}).`));
  }
  const len = Number(r.headers.get("content-length"));
  if (len > maxBytes) {
    await r.body?.cancel().catch(() => {});
    throw new MediaError(TOO_LARGE);
  }
  return r;
}

export async function downloadLimited(fetchFn: typeof fetch, url: string, maxBytes: number, who: string, allowed?: string): Promise<Downloaded> {
  const r = await open(fetchFn, url, maxBytes, who, allowed, DOWNLOAD_TIMEOUT_MS);
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = r.body?.getReader();
  if (!reader) throw new MediaRetry(m(`Hasil dari ${who} kosong.`, `The result from ${who} is empty.`));
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new MediaError(TOO_LARGE);
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { bytes, mime: r.headers.get("content-type") ?? "" };
}

/** Batas waktu unduh ke disk: berkas ratusan MB butuh lebih lama dari unduhan ke memori. */
const FILE_TIMEOUT_MS = 15 * 60_000;

/**
 * Seperti `downloadLimited`, tetapi isinya dialirkan ke berkas `dest` sehingga memori server tidak ikut
 * menampung ratusan MB. Batas ukuran tetap dicek sambil mengalir; berkas dihapus bila gagal.
 */
export async function downloadToFile(fetchFn: typeof fetch, url: string, maxBytes: number, who: string, dest: string, allowed?: string): Promise<{ size: number }> {
  const r = await open(fetchFn, url, maxBytes, who, allowed, FILE_TIMEOUT_MS);
  if (!r.body) throw new MediaRetry(m(`Hasil dari ${who} kosong.`, `The result from ${who} is empty.`));
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _enc, done) {
      size += chunk.length;
      done(size > maxBytes ? new MediaError(TOO_LARGE) : null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream), limit, createWriteStream(dest, { flags: "wx", mode: 0o600 }));
  } catch (e) {
    await rm(dest, { force: true }).catch(() => {});
    if (e instanceof MediaError) throw e;
    throw new MediaRetry(m(`Hasil dari ${who} gagal diunduh.`, `The result from ${who} could not be downloaded.`), { cause: e });
  }
  return { size };
}
