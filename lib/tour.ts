// Tur 360 proyek: kumpulan panorama (foto 360 equirectangular, berkas proyek bertanda pano) yang
// dilihat berkeliling di browser, plus satu link klien bertoken per proyek. Tanpa AI.
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { REVIEW_LINK_DAYS } from "./config.ts";
import { isTokenShape, newReviewToken } from "./content.ts";
import { m } from "./i18n.ts";
import { backOf, MAX_LAT, wrap, type Look } from "./ui/pano360.ts";

/** Batas ukuran satu panorama: seluruh gambar didekode di memori perangkat (HP) sebelum tampil. */
export const MAX_PANO_BYTES = 40 * 1024 * 1024;
export const MAX_TOUR_SCENES = 60;

/** Titik di dalam satu panorama yang membawa ke ruang `to`. */
export type TourLink = Look & { to: number };
export type TourScene = { id: number; title: string; name: string; size_bytes: number; uploader: string | null; links: TourLink[] };

/** Judul bawaan dari nama berkas: tanpa akhiran, pemisah jadi spasi. */
export function defaultSceneTitle(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,10}$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Panorama";
}

/** Panorama yang siap tampil, urut unggah (yang pertama diunggah = ruang pertama tur). */
export function tourScenes(conn: DB, projectId: number): TourScene[] {
  const rows = conn
    .prepare(`SELECT f.id, f.pano_title, f.name, f.size_bytes, u.name AS uploader FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
      WHERE f.project_id=? AND f.pano=1 AND f.status='ready' ORDER BY f.id LIMIT ?`)
    .all(projectId, MAX_TOUR_SCENES) as (Omit<TourScene, "title" | "links"> & { pano_title: string | null })[];
  const ids = new Set(rows.map((r) => r.id));
  const links = conn
    .prepare("SELECT l.from_id, l.to_id, l.lon, l.lat FROM tour_links l JOIN files f ON f.id=l.from_id WHERE f.project_id=? ORDER BY l.to_id")
    .all(projectId) as { from_id: number; to_id: number; lon: number; lat: number }[];
  return rows.map(({ pano_title, ...r }) => ({
    ...r,
    title: pano_title || defaultSceneTitle(r.name),
    links: links.filter((l) => l.from_id === r.id && ids.has(l.to_id)).map((l) => ({ to: l.to_id, lon: l.lon, lat: l.lat })),
  }));
}

export function renameScene(conn: DB, projectId: number, fileId: number, title: string | null): { ok: true } | { ok: false; error: string } {
  const t = (title ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!t) return { ok: false, error: m("Nama ruang wajib diisi.", "Room name is required.") };
  const done = conn.prepare("UPDATE files SET pano_title=? WHERE id=? AND project_id=? AND pano=1 AND status='ready'").run(t, fileId, projectId).changes === 1;
  return done ? { ok: true } : { ok: false, error: m("Panorama tidak ditemukan atau sudah dihapus.", "The panorama was not found or has been deleted.") };
}

// ---------- Titik pindah ----------

type Result = { ok: true } | { ok: false; error: string };

/**
 * Pasang titik dari ruang `from` ke ruang `to`, atau geser bila sudah ada. Titik kembali di ruang tujuan ikut dibuat
 * bila belum ada, dan tidak pernah digeser dari sini: tim mungkin sudah menempatkannya sendiri.
 */
export function saveTourLink(conn: DB, projectId: number, from: number, to: number, look: Look): Result {
  const ids = tourScenes(conn, projectId).map((s) => s.id);
  if (from === to || !ids.includes(from) || !ids.includes(to)) return { ok: false, error: m("Panorama tidak ditemukan atau sudah dihapus.", "The panorama was not found or has been deleted.") };
  if (!Number.isFinite(look.lon) || !Number.isFinite(look.lat) || Math.abs(look.lat) > MAX_LAT) return { ok: false, error: m("Letak titik tidak valid.", "The point position is not valid.") };
  const at = { lon: wrap(look.lon), lat: look.lat }, back = backOf(at);
  conn.transaction(() => {
    conn.prepare("INSERT INTO tour_links (from_id, to_id, lon, lat) VALUES (?,?,?,?) ON CONFLICT(from_id, to_id) DO UPDATE SET lon=excluded.lon, lat=excluded.lat").run(from, to, at.lon, at.lat);
    conn.prepare("INSERT INTO tour_links (from_id, to_id, lon, lat) VALUES (?,?,?,?) ON CONFLICT(from_id, to_id) DO NOTHING").run(to, from, back.lon, back.lat);
  })();
  return { ok: true };
}

/** Hapus jalur antara dua ruang: titik pergi dan titik kembalinya. */
export function removeTourLink(conn: DB, projectId: number, a: number, b: number): boolean {
  return conn
    .prepare("DELETE FROM tour_links WHERE ((from_id=@a AND to_id=@b) OR (from_id=@b AND to_id=@a)) AND from_id IN (SELECT id FROM files WHERE project_id=@projectId)")
    .run({ a, b, projectId }).changes > 0;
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

/** Tanpa nama klien dan proyek: halaman klien tidak menampilkannya. */
export type SharedTour = { project_id: number; scenes: { id: number; title: string; links: TourLink[] }[] };

/** Tur di balik token yang masih berlaku, atau null. Token mati, salah bentuk, dan tidak dikenal dijawab sama. */
export function findSharedTour(conn: DB, token: unknown, now = new Date()): SharedTour | null {
  if (!isTokenShape(token)) return null;
  const s = conn
    .prepare("SELECT project_id, expires_at FROM tour_shares WHERE token=?")
    .get(token) as { project_id: number; expires_at: string } | undefined;
  if (!s || s.expires_at <= now.toISOString()) return null;
  return { project_id: s.project_id, scenes: tourScenes(conn, s.project_id).map((x) => ({ id: x.id, title: x.title, links: x.links })) };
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
