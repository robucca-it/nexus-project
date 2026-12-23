// Gambar di chat tim. Isinya di object storage (bucket privat), alurnya mengikuti lib/files.ts:
// beginImage (baris tanpa message_id + URL unggah) -> browser PUT langsung ke bucket -> checkImages
// (objeknya benar-benar ada dan ukurannya cocok) -> sendTeamMessage menautkannya ke pesan.
// Gambar yang tidak jadi dikirim tidak dihapus saat itu juga (URL unggahnya mungkin masih berlaku);
// sweepUnsentImages membuangnya setelah sehari, bersama objeknya.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { randomBytes } from "node:crypto";
import type { DB } from "./db.ts";
import type { Viewer } from "./access.ts";
import type { ObjectStore, PutTarget } from "./storage.ts";
import { cleanFileName, cleanMime, previewKind } from "./files.ts";
import { keyOf, openRoom, type Room } from "./teamChat.ts";
import { MAX_IMAGES_PER_MESSAGE, MAX_PUT_BYTES } from "./config.ts";
import { m } from "./i18n.ts";

const dim = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 100_000 ? v : null);

/** Catat gambar baru untuk ruang ini dan beri URL unggah. Pemanggil sudah memastikan user boleh masuk ruangnya. */
export async function beginImage(
  conn: DB, store: ObjectStore, p: { room: Room; userId: number; name: unknown; mime: unknown; size: unknown; width?: unknown; height?: unknown; thumb?: boolean },
): Promise<{ ok: true; id: number; put: PutTarget; thumbPut: PutTarget | null } | { ok: false; error: string }> {
  const name = cleanFileName(p.name);
  if (!name) return { ok: false, error: m("Nama file tidak valid.", "Invalid file name.") };
  if (typeof p.size !== "number" || !Number.isSafeInteger(p.size) || p.size <= 0) return { ok: false, error: m("File kosong.", "The file is empty.") };
  // Aplikasi tidak membatasi ukuran gambar; ini batas penyimpanan untuk satu kali kirim.
  if (p.size > MAX_PUT_BYTES) return { ok: false, error: m("Gambar melebihi batas penyimpanan (5 GB per file).", "The image exceeds the storage limit (5 GB per file).") };
  const mime = cleanMime(p.mime);
  if (previewKind(mime) !== "image") return { ok: false, error: m("Gunakan gambar JPG, PNG, WebP, atau GIF.", "Use a JPG, PNG, WebP, or GIF image.") };
  // Kunci acak: tidak bisa ditebak dan tidak memuat nama asli.
  const key = `chat/${randomBytes(16).toString("hex")}`;
  const thumbKey = p.thumb ? `${key}-kecil` : null;
  const put = await store.presignPut(key, { mime, filename: name });
  const thumbPut = thumbKey ? await store.presignPut(thumbKey, { mime: "image/jpeg", filename: "kecil.jpg" }) : null;
  const id = conn
    .prepare("INSERT INTO team_images (scope, project_id, name, object_key, thumb_key, mime, size_bytes, width, height, uploaded_by) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(p.room.scope, p.room.projectId, name, key, thumbKey, mime, p.size, dim(p.width), dim(p.height), p.userId).lastInsertRowid;
  return { ok: true, id: Number(id), put, thumbPut };
}

/**
 * Periksa gambar yang akan dikirim: milik orang ini, untuk ruang ini, dan objeknya sudah ada di bucket.
 * `sentAs` terisi bila semuanya sudah terkirim dalam satu pesan (permintaan kirim diulang karena jawaban
 * pertama tidak sampai), supaya pesannya tidak dobel. Melempar StoreError bila storage tidak bisa dihubungi.
 */
export async function checkImages(conn: DB, store: ObjectStore, userId: number, room: Room, ids: number[]): Promise<{ ok: true; sentAs: number | null } | { ok: false; error: string }> {
  if (ids.length > MAX_IMAGES_PER_MESSAGE) return { ok: false, error: m(`Maksimal ${MAX_IMAGES_PER_MESSAGE} gambar per pesan.`, `Up to ${MAX_IMAGES_PER_MESSAGE} images per message.`) };
  // Batas 23 jam: sapuan membuang gambar yang belum terkirim setelah 24 jam, jadi keduanya tidak bertabrakan.
  const rows = conn
    .prepare(`SELECT id, message_id, object_key, thumb_key, size_bytes FROM team_images
      WHERE id IN (SELECT value FROM json_each(?)) AND uploaded_by=? AND scope=? AND project_id IS ?
        AND (message_id IS NOT NULL OR created_at > datetime('now','-23 hours'))`)
    .all(JSON.stringify(ids), userId, room.scope, room.projectId) as { id: number; message_id: number | null; object_key: string; thumb_key: string | null; size_bytes: number }[];
  if (rows.length !== new Set(ids).size || rows.length !== ids.length) return { ok: false, error: m("Gambar tidak ditemukan. Pilih kembali gambarnya.", "Image not found. Select the image again.") };
  const first = rows[0]?.message_id ?? null;
  if (first !== null && rows.every((r) => r.message_id === first)) return { ok: true, sentAs: first };
  const checked = await Promise.all(rows.map(async (r) => ({ r, head: await store.head(r.object_key), thumb: r.thumb_key ? await store.head(r.thumb_key) : null })));
  for (const { r, head, thumb } of checked) {
    if (!head || head.size !== r.size_bytes) return { ok: false, error: m("Gambar belum tersimpan di penyimpanan. Pilih kembali gambarnya.", "The image has not reached storage. Select the image again.") };
    // Versi kecil gagal terunggah: pakai gambar aslinya.
    if (r.thumb_key && !thumb) conn.prepare("UPDATE team_images SET thumb_key=NULL WHERE id=?").run(r.id);
  }
  return { ok: true, sentAs: null };
}

/** Kunci objek gambar yang sudah terkirim, hanya bila orang ini boleh masuk ruang chat-nya. */
export function imageFor(conn: DB, u: Viewer, id: number): { object_key: string; thumb_key: string | null } | null {
  const r = conn.prepare("SELECT scope, project_id, object_key, thumb_key FROM team_images WHERE id=? AND message_id IS NOT NULL").get(id) as
    | { scope: string; project_id: number | null; object_key: string; thumb_key: string | null } | undefined;
  return r && openRoom(conn, u, keyOf(r.scope, r.project_id)) ? { object_key: r.object_key, thumb_key: r.thumb_key } : null;
}

/** Hapus satu gambar: objek dulu, baru barisnya (bila storage gagal, baris tetap ada untuk dicoba lagi). */
export async function removeTeamImage(conn: DB, store: ObjectStore, id: number): Promise<boolean> {
  const r = conn.prepare("SELECT object_key, thumb_key FROM team_images WHERE id=?").get(id) as { object_key: string; thumb_key: string | null } | undefined;
  if (!r) return false;
  if (r.thumb_key) await store.remove(r.thumb_key);
  await store.remove(r.object_key);
  conn.prepare("DELETE FROM team_images WHERE id=?").run(id);
  return true;
}

/** Buang gambar yang diunggah tetapi tidak pernah dikirim setelah sehari (URL unggahnya sudah lama mati). */
export async function sweepUnsentImages(conn: DB, store: ObjectStore, limit = 20): Promise<number> {
  const ids = conn
    .prepare("SELECT id FROM team_images WHERE message_id IS NULL AND created_at < datetime('now','-1 day') ORDER BY id LIMIT ?")
    .pluck().all(limit) as number[];
  let n = 0;
  for (const id of ids) {
    try {
      if (await removeTeamImage(conn, store, id)) n++;
    } catch (e) {
      console.error(`[chat] gagal membersihkan gambar ${id}:`, e);
    }
  }
  return n;
}
