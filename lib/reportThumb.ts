// Gambar konten terbaik di laporan klien. Alamat gambar dari platform kedaluwarsa dalam hitungan hari, jadi salinan
// kecilnya disimpan bersama laporan saat pertama kali dibutuhkan (web, PDF, atau WhatsApp).
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import sharp from "sharp";
import type { ClientReport } from "./clientReport.ts";
import type { DB } from "./db.ts";

const MAX_BYTES = 12 * 1024 * 1024, TIMEOUT = 6000, RETRY = 10 * 60_000, SIDE = 560;
const failed = new Map<string, number>();

/** Alamat di jaringan sendiri. Server tidak boleh dipakai membuka alamat dalam lewat tautan kiriman pihak ketiga. */
export function isInternal(ip: string): boolean {
  const v4 = ip.toLowerCase().replace(/^::ffff:/, "");
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b < 128) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19));
  }
  return !/^[23][0-9a-f]{3}:/.test(v4); // IPv6: hanya alamat publik (2000::/3)
}

async function download(url: string): Promise<Buffer> {
  const u = new URL(url);
  if (u.protocol !== "https:" || u.port || u.username) throw new Error("alamat tidak diizinkan");
  const ips = await lookup(u.hostname, { all: true });
  if (!ips.length || ips.some((x) => isInternal(x.address))) throw new Error("alamat tidak diizinkan");
  const res = await fetch(u, { redirect: "error", signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += c.byteLength;
    if (size > MAX_BYTES) throw new Error("gambar terlalu besar");
    parts.push(c);
  }
  return Buffer.concat(parts);
}

/** null = kontennya bukan bagian laporan ini, atau gambarnya tidak bisa diambil. Hak akses laporan diperiksa pemanggil. */
export async function reportThumb(conn: DB, r: ClientReport, post: number, get = download): Promise<Buffer | null> {
  if (!r.data.social?.top.some((p) => p.post === post)) return null;
  const saved = conn.prepare("SELECT image FROM report_thumbs WHERE report_id=? AND post_id=?").pluck().get(r.id, post) as Buffer | undefined;
  if (saved) return saved;
  const url = conn.prepare("SELECT thumbnail FROM social_posts WHERE id=?").pluck().get(post) as string | null | undefined;
  const key = `${r.id}:${post}`;
  if (!url || Date.now() - (failed.get(key) ?? 0) < RETRY) return null;
  try {
    const image = await sharp(await get(url), { limitInputPixels: 50_000_000 }).rotate().resize(SIDE, SIDE, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 80 }).toBuffer();
    // Laporan bisa terhapus selama gambarnya diambil.
    conn.prepare("INSERT OR REPLACE INTO report_thumbs (report_id, post_id, image) SELECT id, ?, ? FROM reports WHERE id=?").run(post, image, r.id);
    failed.delete(key);
    return image;
  } catch (e) {
    if (failed.size > 500) failed.clear();
    failed.set(key, Date.now());
    console.error("[gambar laporan]", r.id, post, e instanceof Error ? e.message : e);
    return null;
  }
}
