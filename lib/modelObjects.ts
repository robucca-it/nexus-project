// Benda yang ditambahkan ke satu model 3D dari GLB lain di proyek yang sama, misalnya patung atau perabot hasil Generate 3D.
// File modelnya sendiri tidak pernah diubah: yang disimpan hanya asal GLB-nya, tingginya, dan letaknya. Warna dan letak
// barunya memakai bentuk `Edit` yang sama dengan benda bawaan model (lib/modelEdits.ts).
// Tidak bergantung pada Next.js.
import { z } from "zod";
import { MAX_FILE_BYTES } from "./config.ts";
import type { DB } from "./db.ts";
import { m } from "./i18n.ts";
import { ACTIVE, type PlaceFor } from "./media.ts";
import { EditInput } from "./modelEdits.ts";
import type { At } from "./ui/added3d.ts";
import type { Edit } from "./ui/edit3d.ts";

/** Setiap benda diunduh dan digambar utuh, juga di HP klien. */
export const MAX_MODEL_OBJECTS = 30;
/** Batas satu GLB benda, sama dengan file proyek lain (permintaan Hans 2026-12-31). Yang besar ikut dihitung sebelum model dimuat otomatis (objectBytes). */
export const MAX_OBJECT_BYTES = MAX_FILE_BYTES;

const metres = z.number().min(-1000).max(1000);
/** Tinggi benda dalam meter: 1 cm sampai 100 m. */
export const HeightInput = z.number().min(0.01).max(100);
export const ObjectInput = z.strictObject({
  source: z.number().int().positive(),
  name: z.string().transform((s) => s.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()).pipe(z.string().min(1).max(80)),
  height: HeightInput,
  at: z.tuple([metres, metres, metres, z.number().min(-3.1417).max(3.1417)]),
});
/** Perubahan warna dan letak dari browser, per nomor baris benda tambahan. */
export const ObjectPatch = z.array(z.tuple([z.number().int().positive(), EditInput.nullable()])).min(1).max(MAX_MODEL_OBJECTS);

export type ModelObject = { id: number; source: number; name: string; height: number; at: At; edit: Edit | null };
type Row = { id: number; source_id: number; name: string; height: number; x: number; y: number; z: number; turn: number; edit: string | null };

const editOf = (raw: string | null): Edit | null => {
  if (!raw) return null;
  try {
    const e = EditInput.safeParse(JSON.parse(raw));
    return e.success ? (e.data as Edit) : null;
  } catch {
    return null; // baris rusak: bendanya tampil di tempat pertama kali diletakkan
  }
};

export function readModelObjects(conn: DB, fileId: number): ModelObject[] {
  const rows = conn.prepare("SELECT id, source_id, name, height, x, y, z, turn, edit FROM model_objects WHERE file_id=? ORDER BY id").all(fileId) as Row[];
  return rows.map((r) => ({ id: r.id, source: r.source_id, name: r.name, height: r.height, at: [r.x, r.y, r.z, r.turn], edit: editOf(r.edit) }));
}

/** Ukuran unduhan semua benda tambahan satu model. File yang dipakai beberapa kali diunduh sekali. */
export const objectBytes = (conn: DB, fileId: number): number =>
  conn.prepare("SELECT COALESCE(SUM(size_bytes),0) FROM files WHERE id IN (SELECT source_id FROM model_objects WHERE file_id=?)").pluck().get(fileId) as number;

export function addModelObject(conn: DB, fileId: number, userId: number, o: z.output<typeof ObjectInput>): { ok: true; id: number } | { ok: false; error: string } {
  // Sumbernya harus GLB siap pakai di proyek yang sama: tautan klien ikut membukanya.
  const size = conn.prepare(`SELECT s.size_bytes FROM files s JOIN files f ON f.project_id=s.project_id
    WHERE f.id=? AND s.id=? AND s.id<>f.id AND s.status='ready' AND lower(s.name) LIKE '%.glb'`).pluck().get(fileId, o.source) as number | undefined;
  if (size === undefined) return { ok: false, error: m("File benda tidak ditemukan di proyek ini.", "The object file was not found in this project.") };
  if (size > MAX_OBJECT_BYTES) return { ok: false, error: m("File benda terlalu besar (maksimal 500 MB).", "The object file is too large (maximum 500 MB).") };
  if ((conn.prepare("SELECT count(*) FROM model_objects WHERE file_id=?").pluck().get(fileId) as number) >= MAX_MODEL_OBJECTS)
    return { ok: false, error: m(`Satu model maksimal ${MAX_MODEL_OBJECTS} benda tambahan.`, `Up to ${MAX_MODEL_OBJECTS} added objects per model.`) };
  const [x, y, z, turn] = o.at;
  const r = conn.prepare("INSERT INTO model_objects (file_id, source_id, name, height, x, y, z, turn, created_by, updated_by) VALUES (?,?,?,?,?,?,?,?,?,?)").run(fileId, o.source, o.name, o.height, x, y, z, turn, userId, userId);
  return { ok: true, id: Number(r.lastInsertRowid) };
}

/** false = bendanya sudah dihapus. Berlaku juga untuk `resizeModelObject`. */
export function removeModelObject(conn: DB, fileId: number, id: number): boolean {
  return conn.prepare("DELETE FROM model_objects WHERE id=? AND file_id=?").run(id, fileId).changes === 1;
}
export function resizeModelObject(conn: DB, fileId: number, userId: number, id: number, height: number): boolean {
  return conn.prepare("UPDATE model_objects SET height=?, updated_by=?, updated_at=datetime('now') WHERE id=? AND file_id=?").run(height, userId, id, fileId).changes === 1;
}
/** Benda yang sudah dihapus orang lain dilewati: tidak ada lagi yang perlu disimpan. */
export function writeObjectEdits(conn: DB, fileId: number, userId: number, patch: [number, Edit | null][]): void {
  const put = conn.prepare("UPDATE model_objects SET edit=?, updated_by=?, updated_at=datetime('now') WHERE id=? AND file_id=?");
  conn.transaction(() => { for (const [id, edit] of patch) put.run(edit && JSON.stringify(edit), userId, id, fileId); })();
}

/** GLB satu benda tambahan di model ini, untuk halaman klien. */
export function objectFile(conn: DB, fileId: number, id: number): string | undefined {
  return conn.prepare("SELECT s.object_key FROM model_objects o JOIN files s ON s.id=o.source_id WHERE o.id=? AND o.file_id=? AND s.status='ready'").pluck().get(id, fileId) as string | undefined;
}
/** Nama model yang memakai file ini sebagai benda tambahan. */
export function modelsUsing(conn: DB, sourceId: number): string[] {
  return conn.prepare("SELECT DISTINCT f.name FROM model_objects o JOIN files f ON f.id=o.file_id WHERE o.source_id=? ORDER BY f.name").pluck().all(sourceId) as string[];
}
/** File di proyek ini yang menjadi benda tambahan di model lain, atau dibuat dari foto untuk itu. */
export function objectSources(conn: DB, projectId: number): Set<number> {
  return new Set(conn.prepare(`SELECT o.source_id FROM model_objects o JOIN files s ON s.id=o.source_id WHERE s.project_id=@p
    UNION SELECT file_id FROM media_jobs WHERE project_id=@p AND kind='model' AND file_id IS NOT NULL AND json_extract(params, '$.place.file') IS NOT NULL`).pluck().all({ p: projectId }) as number[]);
}

// ---- Benda dari foto: model 3D-nya dibuat lewat lib/media.ts, lalu diletakkan pemintanya di penampil.

/** Batas satu foto di Tripo. */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
export const PhotoInput = z.strictObject({ photo: z.number().int().positive(), name: ObjectInput.shape.name, height: HeightInput, variant: z.string().max(20) });
/** Benda yang sedang dibuat dari foto. `id` = nomor permintaannya. */
export type Making = { id: number; name: string; height: number };

/** Permintaan yang masih berjalan milik orang ini untuk satu model. Orang lain tidak ikut meletakkannya. */
export function makingFor(conn: DB, fileId: number, userId: number): Making[] {
  const rows = conn.prepare(`SELECT id, params FROM media_jobs WHERE user_id=? AND kind='model' AND status IN ${ACTIVE} AND json_extract(params, '$.place.file')=? ORDER BY id`).all(userId, fileId) as { id: number; params: string }[];
  return rows.map((r) => { const { name, height } = (JSON.parse(r.params) as { place: PlaceFor }).place; return { id: r.id, name, height }; });
}

export type MadeState = { at: "busy" } | { at: "done"; source: { id: number; name: string; bytes: number } } | { at: "failed"; error: string };
/** Keadaan satu permintaan; undefined = bukan milik orang ini atau bukan untuk model ini. */
export function madeState(conn: DB, fileId: number, userId: number, jobId: number): MadeState | undefined {
  const j = conn.prepare(`SELECT j.status, j.error, f.id, f.name, f.size_bytes FROM media_jobs j LEFT JOIN files f ON f.id=j.file_id AND f.status='ready'
    WHERE j.id=? AND j.user_id=? AND j.kind='model' AND json_extract(j.params, '$.place.file')=?`).get(jobId, userId, fileId) as { status: string; error: string | null; id: number | null; name: string; size_bytes: number } | undefined;
  if (!j) return undefined;
  if (j.status === "done") return j.id ? { at: "done", source: { id: j.id, name: j.name, bytes: j.size_bytes } } : { at: "failed", error: m("File hasilnya sudah dihapus.", "The result file has been deleted.") };
  if (j.status === "failed" || j.status === "cancelled") return { at: "failed", error: j.error ?? m("Pembuatan dibatalkan.", "Generation was cancelled.") };
  return { at: "busy" };
}
