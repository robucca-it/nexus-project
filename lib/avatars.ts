// Foto profil yang diunggah sendiri (mis. Memoji dari iPhone). Gambar disimpan di tabel `avatars`;
// users.avatar berisi versi supaya URL berubah tiap ganti foto (cache browser aman).
import type { DB } from "./db.ts";

/** Batas ukuran file. Browser sudah memperkecil ke 256 px PNG (biasanya < 100 KB). */
export const MAX_AVATAR_BYTES = 512 * 1024;

const MIMES = ["image/png", "image/jpeg", "image/webp"] as const;
export type AvatarMime = (typeof MIMES)[number];

/** Jenis gambar dari byte awal (bukan dari nama file atau header klien). SVG/HTML ditolak. */
export function sniffImage(b: Uint8Array): AvatarMime | null {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  if (b.length < 12) return null;
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

export function saveAvatar(conn: DB, userId: number, data: Uint8Array, now = Date.now()): { ok: true } | { ok: false; error: string } {
  if (data.length === 0) return { ok: false, error: "Pilih gambar dulu." };
  if (data.length > MAX_AVATAR_BYTES) return { ok: false, error: "Gambar terlalu besar (maks 512 KB)." };
  const mime = sniffImage(data);
  if (!mime) return { ok: false, error: "Format tidak didukung. Pakai PNG, JPG, atau WebP." };
  const tx = conn.transaction(() => {
    const u = conn.prepare("UPDATE users SET avatar=? WHERE id=?").run(now.toString(36), userId);
    if (u.changes === 0) return false;
    conn.prepare("INSERT INTO avatars (user_id, mime, data) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET mime=excluded.mime, data=excluded.data")
      .run(userId, mime, Buffer.from(data));
    return true;
  });
  return tx() ? { ok: true } : { ok: false, error: "Akun tidak ditemukan." };
}

export function removeAvatar(conn: DB, userId: number) {
  conn.transaction(() => {
    conn.prepare("DELETE FROM avatars WHERE user_id=?").run(userId);
    conn.prepare("UPDATE users SET avatar=NULL WHERE id=?").run(userId);
  })();
}

export function getAvatar(conn: DB, userId: number): { mime: AvatarMime; data: Buffer } | undefined {
  return conn.prepare("SELECT mime, data FROM avatars WHERE user_id=?").get(userId) as { mime: AvatarMime; data: Buffer } | undefined;
}

/** URL foto profil, atau null bila belum mengunggah (tampil inisial). */
export function avatarUrl(userId: number | null | undefined, version: string | null | undefined): string | null {
  return userId && version ? `/avatar/${userId}?v=${encodeURIComponent(version)}` : null;
}
