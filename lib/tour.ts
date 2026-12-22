// Tur 360 proyek: kumpulan panorama (foto 360 equirectangular, berkas proyek bertanda pano) yang
// dilihat berkeliling di browser, plus satu link klien bertoken per proyek. Tanpa AI.
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { REVIEW_LINK_DAYS } from "./config.ts";
import { isTokenShape, newReviewToken } from "./content.ts";
import { m } from "./i18n.ts";

/** Batas ukuran satu panorama: seluruh gambar didekode di memori perangkat (HP) sebelum tampil. */
export const MAX_PANO_BYTES = 40 * 1024 * 1024;
export const MAX_TOUR_SCENES = 60;

export type TourScene = { id: number; title: string; name: string; size_bytes: number; uploader: string | null };

/** Judul bawaan dari nama berkas: tanpa akhiran, pemisah jadi spasi. */
export function defaultSceneTitle(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,10}$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Panorama";
}

/** Panorama yang siap tampil, urut unggah (yang pertama diunggah = ruang pertama tur). */
export function tourScenes(conn: DB, projectId: number): TourScene[] {
  const rows = conn
    .prepare(`SELECT f.id, f.pano_title, f.name, f.size_bytes, u.name AS uploader FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
      WHERE f.project_id=? AND f.pano=1 AND f.status='ready' ORDER BY f.id LIMIT ?`)
    .all(projectId, MAX_TOUR_SCENES) as (Omit<TourScene, "title"> & { pano_title: string | null })[];
  return rows.map(({ pano_title, ...r }) => ({ ...r, title: pano_title || defaultSceneTitle(r.name) }));
}

export function renameScene(conn: DB, projectId: number, fileId: number, title: string | null): { ok: true } | { ok: false; error: string } {
  const t = (title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!t) return { ok: false, error: m("Nama ruang wajib diisi.", "Room name is required.") };
  const done = conn.prepare("UPDATE files SET pano_title=? WHERE id=? AND project_id=? AND pano=1 AND status='ready'").run(t, fileId, projectId).changes === 1;
  return done ? { ok: true } : { ok: false, error: m("Panorama tidak ditemukan atau sudah dihapus.", "The panorama was not found or has been deleted.") };
}

// ---------- Link klien ----------

export type TourShare = { token: string; expires_at: string };

/** Link klien yang masih berlaku untuk proyek ini, atau null. */
export function tourShare(conn: DB, projectId: number, now = new Date()): TourShare | null {
  const s = conn.prepare("SELECT token, expires_at FROM tour_shares WHERE project_id=?").get(projectId) as TourShare | undefined;
  return s && s.expires_at > now.toISOString() ? s : null;
}

/** Buat (atau ganti) link klien. Link lama langsung tidak berlaku. Butuh minimal satu panorama. */
export function createTourShare(conn: DB, projectId: number, now = new Date()): { ok: true; token: string } | { ok: false; error: string } {
  if (tourScenes(conn, projectId).length === 0) return { ok: false, error: m("Unggah minimal satu panorama terlebih dahulu.", "Upload at least one panorama first.") };
  const token = newReviewToken();
  conn.prepare("INSERT INTO tour_shares (project_id, token, expires_at) VALUES (?, ?, ?) ON CONFLICT(project_id) DO UPDATE SET token=excluded.token, expires_at=excluded.expires_at")
    .run(projectId, token, new Date(now.getTime() + REVIEW_LINK_DAYS * 86_400_000).toISOString());
  return { ok: true, token };
}

export function revokeTourShare(conn: DB, projectId: number): boolean {
  return conn.prepare("DELETE FROM tour_shares WHERE project_id=?").run(projectId).changes === 1;
}

export type SharedTour = { project_id: number; title: string; client: string; scenes: { id: number; title: string }[] };

/** Tur di balik token yang masih berlaku, atau null. Token mati, salah bentuk, dan tidak dikenal dijawab sama. */
export function findSharedTour(conn: DB, token: unknown, now = new Date()): SharedTour | null {
  if (!isTokenShape(token)) return null;
  const s = conn
    .prepare(`SELECT s.project_id, s.expires_at, p.title, c.name AS client FROM tour_shares s
      JOIN projects p ON p.id=s.project_id JOIN clients c ON c.id=p.client_id WHERE s.token=?`)
    .get(token) as { project_id: number; expires_at: string; title: string; client: string } | undefined;
  if (!s || s.expires_at <= now.toISOString()) return null;
  return { project_id: s.project_id, title: s.title, client: s.client, scenes: tourScenes(conn, s.project_id).map((x) => ({ id: x.id, title: x.title })) };
}

/**
 * Kunci objek satu panorama untuk pemegang token. Hanya panorama proyek di balik token itu:
 * berkas proyek lain, atau berkas proyek ini yang bukan panorama, tidak pernah terbuka lewat jalur ini.
 */
export function sharedSceneKey(conn: DB, token: unknown, fileId: number, now = new Date()): string | null {
  const t = findSharedTour(conn, token, now);
  if (!t || !Number.isSafeInteger(fileId)) return null;
  return (conn.prepare("SELECT object_key FROM files WHERE id=? AND project_id=? AND pano=1 AND status='ready'").pluck().get(fileId, t.project_id) as string | undefined) ?? null;
}
