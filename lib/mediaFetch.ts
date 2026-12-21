// Unduh hasil generate dari CDN penyedia (Higgsfield, Tripo) ke memori dengan batas ukuran.
// Tanpa header Authorization: hasil ada di CDN, kunci tidak boleh ikut terkirim.
import { MediaError, MediaRetry, type Downloaded } from "./mediaProvider.ts";

const DOWNLOAD_TIMEOUT_MS = 180_000;

/** `who` = nama penyedia untuk pesan galat. `allowed` = awalan tambahan selain https:// (server tiruan saat uji). */
export async function downloadLimited(fetchFn: typeof fetch, url: string, maxBytes: number, who: string, allowed?: string): Promise<Downloaded> {
  if (!url.startsWith("https://") && !(allowed && url.startsWith(allowed))) throw new MediaError("Alamat hasil nggak sah.");
  let r: Response;
  try {
    r = await fetchFn(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (e) {
    throw new MediaRetry(`Hasil dari ${who} gagal diunduh.`, { cause: e });
  }
  if (!r.ok) {
    await r.body?.cancel().catch(() => {});
    if (r.status >= 500 || r.status === 429) throw new MediaRetry(`Unduh hasil gagal (${r.status}).`);
    throw new MediaError(`Hasil di ${who} nggak bisa diunduh (${r.status}).`);
  }
  const len = Number(r.headers.get("content-length"));
  if (len > maxBytes) {
    await r.body?.cancel().catch(() => {});
    throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = r.body?.getReader();
  if (!reader) throw new MediaRetry(`Hasil dari ${who} kosong.`);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new MediaError("Berkas hasil terlalu besar untuk disimpan.");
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
