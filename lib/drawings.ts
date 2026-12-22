// Review gambar kerja: satu "gambar" punya beberapa versi (berkas proyek), catatan tim, dan
// keputusan setuju/revisi dari tim atau dari klien lewat link bertoken. Tanpa AI.
// Status selalu tentang SATU versi tertentu (review_file_id = versi yang dikirim untuk direview),
// bukan "versi terbaru": versi baru yang diunggah belakangan tidak ikut disetujui dan tidak
// terlihat klien sampai tim meminta review untuk versi itu.
// Tidak bergantung pada Next.js.
import type { DB } from "./db.ts";
import { REVIEW_LINK_DAYS } from "./config.ts";
import { isTokenShape, newReviewToken } from "./content.ts";
import { m } from "./i18n.ts";

export const MAX_DRAWINGS = 200;
export const MAX_DRAWING_NOTES = 500;

export type DrawingVersion = { id: number; no: number; name: string; mime: string; size_bytes: number; uploaded_on: string; uploader: string | null };
export type DrawingNote = { id: number; kind: "komentar" | "setuju" | "revisi"; body: string | null; who: string | null; from_client: number; version_no: number | null; at: string };
export type Drawing = {
  id: number; title: string; status: string; share_token: string | null; share_expires_at: string | null;
  /** Versi yang dikirim untuk direview (yang dimaksud oleh status), atau null. */
  review_file_id: number | null; review_no: number | null;
  versions: DrawingVersion[]; notes: DrawingNote[];
};
type Result = { ok: true } | { ok: false; error: string };

const line = (s: string | null | undefined, max: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (s: string | null | undefined, max: number) => (s ?? "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);

function versionsOf(conn: DB, drawingId: number): DrawingVersion[] {
  const rows = conn
    .prepare(`SELECT f.id, f.name, f.mime, f.size_bytes, date(f.created_at, '+7 hours') AS uploaded_on, u.name AS uploader
      FROM files f LEFT JOIN users u ON u.id=f.uploaded_by WHERE f.drawing_id=? AND f.status='ready' ORDER BY f.id`)
    .all(drawingId) as Omit<DrawingVersion, "no">[];
  return rows.map((r, i) => ({ ...r, no: i + 1 })).reverse(); // terbaru dulu
}

/** Semua gambar kerja satu proyek (terbaru dulu) dengan versi (terbaru dulu) dan catatan (terlama dulu). */
export function listDrawings(conn: DB, projectId: number): Drawing[] {
  const rows = conn.prepare("SELECT id, title, status, share_token, share_expires_at, review_file_id FROM drawings WHERE project_id=? ORDER BY id DESC").all(projectId) as Omit<Drawing, "versions" | "notes" | "review_no">[];
  const notes = conn.prepare(`SELECT n.id, n.kind, n.body, COALESCE(u.name, n.author) AS who, n.user_id IS NULL AS from_client, n.file_id,
      strftime('%Y-%m-%d %H:%M', n.created_at, '+7 hours') AS at
    FROM drawing_notes n LEFT JOIN users u ON u.id=n.user_id WHERE n.drawing_id=? ORDER BY n.id`);
  return rows.map((d) => {
    const versions = versionsOf(conn, d.id);
    const noOf = new Map(versions.map((v) => [v.id, v.no]));
    const ns = (notes.all(d.id) as (Omit<DrawingNote, "version_no"> & { file_id: number | null })[])
      .map(({ file_id, ...n }): DrawingNote => ({ ...n, version_no: file_id === null ? null : noOf.get(file_id) ?? null }));
    return { ...d, review_no: d.review_file_id === null ? null : noOf.get(d.review_file_id) ?? null, versions, notes: ns };
  });
}

export function addDrawing(conn: DB, projectId: number, userId: number, title: string | null): { ok: true; id: number } | { ok: false; error: string } {
  const t = line(title, 160);
  if (!t) return { ok: false, error: m("Nama gambar wajib diisi.", "Drawing name is required.") };
  const count = conn.prepare("SELECT COUNT(*) FROM drawings WHERE project_id=?").pluck().get(projectId) as number;
  if (count >= MAX_DRAWINGS) return { ok: false, error: m(`Maksimal ${MAX_DRAWINGS} gambar kerja per proyek.`, `Up to ${MAX_DRAWINGS} drawings per project.`) };
  return { ok: true, id: Number(conn.prepare("INSERT INTO drawings (project_id, title, created_by) VALUES (?, ?, ?)").run(projectId, t, userId).lastInsertRowid) };
}

/** Hapus gambar beserta catatannya. Berkas versinya tetap ada sebagai berkas proyek biasa. */
export function deleteDrawing(conn: DB, projectId: number, id: number): boolean {
  return conn.prepare("DELETE FROM drawings WHERE id=? AND project_id=?").run(id, projectId).changes === 1;
}

const latestFileId = (conn: DB, drawingId: number) =>
  conn.prepare("SELECT MAX(id) FROM files WHERE drawing_id=? AND status='ready'").pluck().get(drawingId) as number | null;

type Row = { id: number; status: string; review_file_id: number | null };
const find = (conn: DB, projectId: number, id: number) => conn.prepare("SELECT id, status, review_file_id FROM drawings WHERE id=? AND project_id=?").get(id, projectId) as Row | undefined;
const GONE = m("Gambar kerja tidak ditemukan atau sudah dihapus.", "The drawing was not found or has been deleted.");

/** Kirim versi terbaru untuk direview. Butuh minimal satu versi; versi yang sedang direview atau sudah disetujui tidak dikirim lagi. */
export function requestReview(conn: DB, projectId: number, id: number): Result {
  return conn.transaction((): Result => {
    const d = find(conn, projectId, id);
    if (!d) return { ok: false, error: GONE };
    const latest = latestFileId(conn, id);
    if (latest === null) return { ok: false, error: m("Unggah minimal satu versi terlebih dahulu.", "Upload at least one version first.") };
    if (d.status === "review" && d.review_file_id === latest) return { ok: false, error: m("Versi ini sudah menunggu tinjauan.", "This version is already awaiting review.") };
    if (d.status === "disetujui" && d.review_file_id === latest) return { ok: false, error: m("Versi ini sudah disetujui. Unggah versi baru jika ada perubahan.", "This version is already approved. Upload a new version for any changes.") };
    conn.prepare("UPDATE drawings SET status='review', review_file_id=? WHERE id=?").run(latest, id);
    return { ok: true };
  })();
}

type NoteInput = {
  userId: number | null; author: string | null; kind: DrawingNote["kind"]; body: string | null;
  /** Versi yang tampil di halaman saat tombol keputusan ditekan (id berkas). */
  seen?: number | null;
};

function insertNote(conn: DB, d: Row, p: NoteInput): Result {
  const body = para(p.body, 2000) || null;
  if (p.kind !== "setuju" && (!body || body.length < 3)) return { ok: false, error: p.kind === "revisi" ? m("Catatan revisi wajib diisi.", "Revision notes are required.") : m("Komentar wajib diisi.", "Comment is required.") };
  const decision = p.kind !== "komentar";
  if (decision && (d.status !== "review" || d.review_file_id === null)) return { ok: false, error: m("Gambar ini sedang tidak menunggu tinjauan.", "This drawing is not awaiting review.") };
  // Keputusan hanya sah untuk versi yang benar-benar dilihat: bila tim mengirim versi lain untuk
  // direview setelah halaman dibuka, pemutus harus melihat versi itu dulu.
  if (decision && p.seen !== d.review_file_id) return { ok: false, error: m("Versi gambar telah berubah. Muat ulang halaman sebelum memutuskan.", "The drawing version has changed. Reload the page before deciding.") };
  const count = conn.prepare("SELECT COUNT(*) FROM drawing_notes WHERE drawing_id=?").pluck().get(d.id) as number;
  if (count >= MAX_DRAWING_NOTES) return { ok: false, error: m("Jumlah catatan pada gambar ini sudah mencapai batas.", "This drawing has reached its note limit.") };
  conn.prepare("INSERT INTO drawing_notes (drawing_id, file_id, user_id, author, kind, body) VALUES (?, ?, ?, ?, ?, ?)")
    .run(d.id, decision ? d.review_file_id : latestFileId(conn, d.id), p.userId, p.author, p.kind, body);
  if (decision) conn.prepare("UPDATE drawings SET status=? WHERE id=?").run(p.kind === "setuju" ? "disetujui" : "revisi", d.id);
  return { ok: true };
}

/**
 * Catatan dari tim. Komentar boleh kapan saja (dicatat pada versi terbaru); setuju/revisi hanya
 * saat status "review" dan untuk versi yang direview, jadi klik ganda atau dua orang yang
 * memutuskan bersamaan tidak tercatat dua kali.
 */
export function addTeamNote(conn: DB, projectId: number, id: number, p: { userId: number; kind: DrawingNote["kind"]; body: string | null; seen?: number | null }): Result {
  return conn.transaction((): Result => {
    const d = find(conn, projectId, id);
    if (!d) return { ok: false, error: GONE };
    return insertNote(conn, d, { ...p, author: null });
  }).immediate();
}

// ---------- Link klien ----------

/** Buat (atau ganti) link klien. Link lama, bila ada, langsung tidak berlaku. */
export function createShare(conn: DB, projectId: number, id: number, now = new Date()): { ok: true; token: string } | { ok: false; error: string } {
  const d = find(conn, projectId, id);
  if (!d) return { ok: false, error: GONE };
  if (d.review_file_id === null) return { ok: false, error: m("Ajukan tinjauan sebelum membuat tautan klien.", "Request a review before creating a client link.") };
  const token = newReviewToken();
  conn.prepare("UPDATE drawings SET share_token=?, share_expires_at=? WHERE id=?").run(token, new Date(now.getTime() + REVIEW_LINK_DAYS * 86_400_000).toISOString(), id);
  return { ok: true, token };
}

export function revokeShare(conn: DB, projectId: number, id: number): boolean {
  return conn.prepare("UPDATE drawings SET share_token=NULL, share_expires_at=NULL WHERE id=? AND project_id=?").run(id, projectId).changes === 1;
}

export type SharedDrawing = {
  id: number; title: string; status: string; client: string;
  /** Versi yang dikirim untuk direview; null bila versi itu sudah dihapus. Versi lain tidak pernah ikut. */
  version: { id: number; no: number; name: string; mime: string; object_key: string } | null;
  /** Hanya keputusan yang ditulis lewat link; komentar internal tim tidak pernah ikut. */
  decisions: { kind: "setuju" | "revisi"; body: string | null; who: string | null; at: string }[];
};

/** Gambar di balik token yang masih berlaku, atau null. Token mati, salah bentuk, dan tidak dikenal dijawab sama. */
export function findShared(conn: DB, token: unknown, now = new Date()): SharedDrawing | null {
  if (!isTokenShape(token)) return null;
  const d = conn
    .prepare(`SELECT d.id, d.title, d.status, d.share_expires_at, d.review_file_id, c.name AS client FROM drawings d
      JOIN projects p ON p.id=d.project_id JOIN clients c ON c.id=p.client_id WHERE d.share_token=?`)
    .get(token) as { id: number; title: string; status: string; share_expires_at: string | null; review_file_id: number | null; client: string } | undefined;
  if (!d || !d.share_expires_at || d.share_expires_at <= now.toISOString()) return null;
  const version = conn
    .prepare(`SELECT f.id, f.name, f.mime, f.object_key,
        (SELECT COUNT(*) FROM files o WHERE o.drawing_id=f.drawing_id AND o.status='ready' AND o.id<=f.id) AS no
      FROM files f WHERE f.id=? AND f.drawing_id=? AND f.status='ready'`)
    .get(d.review_file_id, d.id) as SharedDrawing["version"] | undefined;
  const decisions = conn
    .prepare(`SELECT kind, body, author AS who, strftime('%Y-%m-%d %H:%M', created_at, '+7 hours') AS at FROM drawing_notes
      WHERE drawing_id=? AND user_id IS NULL AND kind IN ('setuju','revisi') ORDER BY id`)
    .all(d.id) as SharedDrawing["decisions"];
  return { id: d.id, title: d.title, status: d.status, client: d.client, version: version ?? null, decisions };
}

/** Keputusan klien lewat link. Hanya saat status "review" dan untuk versi yang tampil di halamannya. */
export function clientDrawingDecision(conn: DB, p: { token: unknown; decision: "setuju" | "revisi"; author: string | null; body: string | null; seen?: number | null; now?: Date }): Result {
  return conn.transaction((): Result => {
    const d = findShared(conn, p.token, p.now);
    if (!d) return { ok: false, error: m("Tautan sudah tidak aktif. Silakan minta tautan baru kepada tim WP Build.", "This link is no longer active. Please request a new one from the WP Build team.") };
    return insertNote(conn, { id: d.id, status: d.status, review_file_id: d.version?.id ?? null }, { userId: null, author: line(p.author, 80) || m("Klien", "Client"), kind: p.decision, body: p.body, seen: p.seen });
  }).immediate();
}
