// Link klien untuk satu model 3D: klien memutar model dan masuk Tur 3D tanpa login. Per file, bukan per proyek,
// karena ruang umum bisa memuat model dari beberapa klien sekaligus.
// Tidak bergantung pada Next.js.
import { REVIEW_LINK_DAYS } from "./config.ts";
import { isTokenShape, newReviewToken } from "./content.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { defaultSceneTitle } from "./tour.ts";

const READY = "f.status='ready' AND lower(f.name) LIKE '%.glb'";

export type ModelShare = { token: string; expires_at: string };

/** Link klien yang masih berlaku untuk model ini, atau null. */
export function modelShare(conn: DB, fileId: number, now = new Date()): ModelShare | null {
  const s = conn.prepare("SELECT token, expires_at FROM model_shares WHERE file_id=?").get(fileId) as ModelShare | undefined;
  return s && s.expires_at > now.toISOString() ? s : null;
}

/** Buat (atau ganti) link klien. Link lama untuk model ini langsung tidak berlaku. */
export function createModelShare(conn: DB, projectId: number, fileId: number, now = new Date()): { ok: true; token: string } | { ok: false; error: string } {
  if (!conn.prepare(`SELECT 1 FROM files f WHERE f.id=? AND f.project_id=? AND ${READY}`).get(fileId, projectId))
    return { ok: false, error: m("Model tidak ditemukan atau sudah dihapus.", "The model was not found or has been deleted.") };
  const token = newReviewToken();
  conn.prepare("INSERT INTO model_shares (file_id, token, expires_at) VALUES (?, ?, ?) ON CONFLICT(file_id) DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at")
    .run(fileId, token, new Date(now.getTime() + REVIEW_LINK_DAYS * 86_400_000).toISOString());
  return { ok: true, token };
}

export function revokeModelShare(conn: DB, projectId: number, fileId: number): boolean {
  return conn.prepare("DELETE FROM model_shares WHERE file_id IN (SELECT id FROM files WHERE id=? AND project_id=?)").run(fileId, projectId).changes === 1;
}

/** Tanpa nama klien dan proyek: halaman klien tidak menampilkannya. */
export type SharedModel = { file_id: number; object_key: string; size_bytes: number; title: string };

/** Model di balik token yang masih berlaku, atau null. Token mati, salah bentuk, dan tidak dikenal dijawab sama. */
export function findSharedModel(conn: DB, token: unknown, now = new Date()): SharedModel | null {
  if (!isTokenShape(token)) return null;
  const s = conn
    .prepare(`SELECT s.expires_at, f.id AS file_id, f.object_key, f.size_bytes, f.name FROM model_shares s
      JOIN files f ON f.id=s.file_id WHERE s.token=? AND ${READY}`)
    .get(token) as { expires_at: string; file_id: number; object_key: string; size_bytes: number; name: string } | undefined;
  if (!s || s.expires_at <= now.toISOString()) return null;
  return { file_id: s.file_id, object_key: s.object_key, size_bytes: s.size_bytes, title: defaultSceneTitle(s.name) };
}
