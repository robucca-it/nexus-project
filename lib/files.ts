// Berkas proyek: metadata di SQLite, isi di object storage (lib/storage.ts).
// Alur unggah: beginUpload (baris 'pending' + URL unggah) -> browser PUT langsung ke bucket
// -> finishUpload (cek objek benar-benar ada dan ukurannya cocok, lalu 'ready').
//
// Aturan yang menjaga bucket tidak berisi objek tanpa catatan: baris unggahan yang belum
// dikonfirmasi TIDAK dihapus saat unggahan gagal atau dibatalkan. Selama URL unggahnya masih
// berlaku, objek masih bisa muncul di kunci itu (mis. PUT yang selesai tepat setelah dibatalkan),
// jadi barisnya dibiarkan 'pending' dan baru dibuang sweepStaleUploads setelah URL itu lama
// kedaluwarsa, bersama objeknya bila ada. Baris 'pending' tidak tampil di daftar mana pun.
// Sisa yang diterima: berkas siap pakai yang dihapus kurang dari sejam setelah diunggah. Pengunggahnya
// masih memegang URL unggah yang berlaku dan, bila sengaja memakainya lagi, bisa menaruh objek tanpa
// catatan (tidak bisa diunduh siapa pun, hanya memakan tempat).
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import { MAX_PANO_BYTES, MAX_TOUR_SCENES } from "./tour.ts";
import { randomBytes } from "node:crypto";
import type { DB } from "./db.ts";
import { MAX_FILE_BYTES } from "./config.ts";
import type { ObjectStore, PutTarget } from "./storage.ts";
import { fmtBytes } from "./util.ts";
import { m } from "./i18n.ts";

/** uploaded_on: tanggal unggah menurut WIB (YYYY-MM-DD); created_at di tabel tersimpan dalam UTC. */
export type FileRow = { id: number; name: string; mime: string; size_bytes: number; uploaded_on: string; uploader: string | null; content_id: number | null; board: number; drawing_id: number | null; pano: number };
/** Lampiran satu butir konten. */
export type Attachment = { id: number; content_id: number; name: string; mime: string; size_bytes: number };

const MAX_NAME = 200;
// Karakter kontrol, dan penanda arah teks yang bisa menyamarkan ekstensi (mis. "gambar‮fdp.exe").
const UNSAFE_CHARS = /[\u0000-\u001f\u007f‎‏‪-‮⁦-⁩]/g;

/** Nama berkas untuk ditampilkan dan diunduh: tanpa folder, tanpa karakter kontrol, maks 200 karakter (ekstensi dipertahankan). */
export function cleanFileName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const base = raw.split(/[\\/]/).pop() ?? "";
  // Spasi dirapikan dulu (tab dan baris baru menjadi satu spasi), baru karakter tak terlihat dibuang.
  let name = base.normalize("NFC").replace(/\s+/g, " ").replace(UNSAFE_CHARS, "").trim();
  if (name.length > MAX_NAME) {
    const ext = /\.[A-Za-z0-9]{1,10}$/.exec(name)?.[0] ?? "";
    name = name.slice(0, MAX_NAME - ext.length).trim() + ext;
  }
  return name && name !== "." && name !== ".." ? name : null;
}

/** Jenis berkas menurut browser. Hanya untuk label dan header Content-Type, bukan untuk keputusan keamanan. */
export function cleanMime(raw: unknown): string {
  const ok = typeof raw === "string" && /^[a-z0-9][a-z0-9!#$&^_.+-]{0,60}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,60}$/i.test(raw);
  return ok ? (raw as string).toLowerCase() : "application/octet-stream";
}

/** Catat unggahan baru sebagai 'pending' dan beri URL unggah. Pemanggil sudah memastikan user boleh mengakses proyeknya. */
export async function beginUpload(
  conn: DB,
  store: ObjectStore,
  p: { projectId: number; userId: number; name: unknown; mime: unknown; size: unknown; contentId?: number | null; board?: boolean; drawingId?: number | null; model?: boolean; pano?: boolean },
): Promise<{ ok: true; id: number; put: PutTarget } | { ok: false; error: string }> {
  const name = cleanFileName(p.name);
  if (!name) return { ok: false, error: m("Nama file tidak valid.", "Invalid file name.") };
  if (typeof p.size !== "number" || !Number.isSafeInteger(p.size) || p.size <= 0) return { ok: false, error: m("File kosong.", "The file is empty.") };
  if (p.size > MAX_FILE_BYTES) return { ok: false, error: m(`Ukuran file melebihi batas (maksimal ${fmtBytes(MAX_FILE_BYTES)}).`, `The file is too large (maximum ${fmtBytes(MAX_FILE_BYTES)}).`) };
  const mime = cleanMime(p.mime);
  // Lampiran konten: kontennya harus milik proyek yang sama.
  const contentId = p.contentId ?? null;
  if (contentId !== null && !conn.prepare("SELECT 1 FROM content_items WHERE id=? AND project_id=?").get(contentId, p.projectId)) return { ok: false, error: m("Konten tidak ditemukan.", "Content not found.") };
  // Moodboard menampilkan berkas sebagai gambar, jadi hanya jenis gambar yang umum.
  const board = p.board === true;
  if (board && (contentId !== null || previewKind(mime) !== "image")) return { ok: false, error: m("Moodboard hanya menerima JPG, PNG, WebP, atau GIF.", "The moodboard only accepts JPG, PNG, WebP, or GIF.") };
  // Versi gambar kerja: gambarnya harus milik proyek yang sama, dan jenisnya harus bisa dibuka di browser.
  const drawingId = p.drawingId ?? null;
  if (drawingId !== null) {
    if (contentId !== null || board || !conn.prepare("SELECT 1 FROM drawings WHERE id=? AND project_id=?").get(drawingId, p.projectId)) return { ok: false, error: m("Gambar kerja tidak ditemukan.", "Drawing not found.") };
    if (mime !== "application/pdf" && previewKind(mime) !== "image") return { ok: false, error: m("File harus berupa PDF, JPG, PNG, atau WebP.", "The file must be a PDF, JPG, PNG, or WebP.") };
  }
  // Halaman Model 3D hanya bisa menampilkan GLB; isi berkasnya diperiksa saat ringkasan dibuat.
  if (p.model && (contentId !== null || board || drawingId !== null || !/\.glb$/i.test(name))) return { ok: false, error: m("Model 3D harus berupa file .glb. Untuk SketchUp, ekspor ke GLB terlebih dahulu.", "3D models must be .glb files. From SketchUp, export to GLB first.") };
  // Panorama tur 360: gambar yang bisa dijadikan tekstur di browser, dengan batas ukuran sendiri.
  const pano = p.pano === true;
  if (pano) {
    if (contentId !== null || board || drawingId !== null || p.model || !/^image\/(jpeg|png|webp)$/.test(mime)) return { ok: false, error: m("Panorama harus berupa JPG, PNG, atau WebP.", "Panoramas must be JPG, PNG, or WebP.") };
    if (p.size > MAX_PANO_BYTES) return { ok: false, error: m(`Ukuran panorama melebihi batas (maksimal ${fmtBytes(MAX_PANO_BYTES)}).`, `The panorama is too large (maximum ${fmtBytes(MAX_PANO_BYTES)}).`) };
    const count = conn.prepare("SELECT COUNT(*) FROM files WHERE project_id=? AND pano=1").pluck().get(p.projectId) as number;
    if (count >= MAX_TOUR_SCENES) return { ok: false, error: m(`Satu tur maksimal ${MAX_TOUR_SCENES} panorama.`, `Up to ${MAX_TOUR_SCENES} panoramas per tour.`) };
  }
  // Kunci acak 128-bit: tidak bisa ditebak dan tidak memuat nama asli (nama bisa berisi nama klien).
  const key = `projects/${p.projectId}/${randomBytes(16).toString("hex")}`;
  const put = await store.presignPut(key, { mime, filename: name });
  const info = conn
    .prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, content_id, board, drawing_id, pano) VALUES (?,?,?,?,?,?,?,?,?,?)")
    .run(p.projectId, name, key, mime, p.size, p.userId, contentId, board ? 1 : 0, drawingId, pano ? 1 : 0);
  return { ok: true, id: Number(info.lastInsertRowid), put };
}

/**
 * Konfirmasi unggahan: objek harus ada di bucket dengan ukuran yang dicatat. Ukuran yang tidak cocok
 * berarti isi yang diunggah bukan berkas yang didaftarkan: objeknya dihapus dan barisnya tetap
 * 'pending' (lihat aturan di atas). Aman dipanggil ulang. Melempar StoreError bila storage tidak
 * bisa dihubungi; baris tetap 'pending' sehingga konfirmasi bisa dicoba lagi.
 */
export async function finishUpload(conn: DB, store: ObjectStore, id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const f = conn.prepare("SELECT object_key, size_bytes, status FROM files WHERE id=?").get(id) as
    | { object_key: string; size_bytes: number; status: string }
    | undefined;
  if (!f) return { ok: false, error: m("File tidak ditemukan.", "File not found.") };
  if (f.status === "ready") return { ok: true };
  const head = await store.head(f.object_key);
  if (!head) return { ok: false, error: m("File belum tersimpan di penyimpanan. Unggah kembali.", "The file has not reached storage. Upload it again.") };
  if (head.size !== f.size_bytes) {
    await store.remove(f.object_key);
    return { ok: false, error: m("Ukuran file tidak sesuai. Unggah kembali.", "The file size does not match. Upload it again.") };
  }
  conn.prepare("UPDATE files SET status='ready' WHERE id=? AND status='pending'").run(id);
  return { ok: true };
}

/**
 * Hapus berkas: objek di bucket dulu, baru barisnya. Bila storage gagal (melempar StoreError),
 * baris tetap ada sehingga bisa dicoba lagi; menghapus objek yang sudah tidak ada tetap berhasil.
 * Dipakai untuk berkas siap pakai yang dihapus user dan oleh sweepStaleUploads.
 */
export async function removeFile(conn: DB, store: ObjectStore, id: number): Promise<boolean> {
  const key = conn.prepare("SELECT object_key FROM files WHERE id=?").pluck().get(id) as string | undefined;
  if (!key) return false;
  await store.remove(key);
  conn.transaction(() => {
    // Versi gambar kerja yang sedang direview atau sudah disetujui dihapus: review atau
    // persetujuan itu tidak punya objek lagi, jadi gambarnya kembali ke draf (catatannya tetap).
    conn.prepare("UPDATE drawings SET status='draf' WHERE review_file_id=? AND status IN ('review','disetujui')").run(id);
    conn.prepare("DELETE FROM files WHERE id=?").run(id);
  })();
  return true;
}

/**
 * Bersihkan unggahan yang tidak pernah dikonfirmasi (gagal, dibatalkan, tab ditutup) setelah sehari:
 * jauh lebih lama dari umur URL unggah (1 jam), jadi tidak mengenai unggahan yang masih berjalan
 * dan kuncinya sudah tidak bisa ditulisi lagi. Kegagalan per berkas hanya dicatat; barisnya
 * dicoba lagi di sapuan berikutnya.
 */
export async function sweepStaleUploads(conn: DB, store: ObjectStore, limit = 20): Promise<number> {
  const ids = conn
    .prepare("SELECT id FROM files WHERE status='pending' AND created_at < datetime('now','-1 day') ORDER BY id LIMIT ?")
    .pluck()
    .all(limit) as number[];
  let removed = 0;
  for (const id of ids) {
    try {
      if (await removeFile(conn, store, id)) removed++;
    } catch (e) {
      console.error(`[berkas] gagal membersihkan unggahan ${id}:`, e);
    }
  }
  return removed;
}

/** Berkas siap pakai milik satu proyek (terbaru dulu), plus jumlah dan total ukuran seluruhnya. */
export function listFiles(conn: DB, projectId: number, limit = 200): { rows: FileRow[]; count: number; bytes: number } {
  const rows = conn
    .prepare(
      `SELECT f.id, f.name, f.mime, f.size_bytes, date(f.created_at, '+7 hours') AS uploaded_on, u.name AS uploader, f.content_id, f.board, f.drawing_id, f.pano
       FROM files f LEFT JOIN users u ON u.id=f.uploaded_by
       WHERE f.project_id=? AND f.status='ready' ORDER BY f.id DESC LIMIT ?`,
    )
    .all(projectId, limit) as FileRow[];
  const tot = conn
    .prepare("SELECT COUNT(*) AS count, COALESCE(SUM(size_bytes), 0) AS bytes FROM files WHERE project_id=? AND status='ready'")
    .get(projectId) as { count: number; bytes: number };
  return { rows, ...tot };
}

/** Berkas siap unduh beserta agency proyeknya (untuk cek akses di rute unduh). */
export function readyFile(conn: DB, id: number): { object_key: string; agency: string; mime: string; name: string; size_bytes: number } | undefined {
  return conn
    .prepare("SELECT f.object_key, p.agency, f.mime, f.name, f.size_bytes FROM files f JOIN projects p ON p.id=f.project_id WHERE f.id=? AND f.status='ready'")
    .get(id) as { object_key: string; agency: string; mime: string; name: string; size_bytes: number } | undefined;
}

/** Lampiran siap pakai untuk sekumpulan butir konten satu proyek, dikelompokkan per konten (urut unggah). */
export function attachmentsFor(conn: DB, projectId: number, contentIds: number[]): Map<number, Attachment[]> {
  const out = new Map<number, Attachment[]>();
  if (contentIds.length === 0) return out;
  const rows = conn
    .prepare(
      `SELECT id, content_id, name, mime, size_bytes FROM files
       WHERE project_id=? AND status='ready' AND content_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .all(projectId, JSON.stringify(contentIds)) as Attachment[];
  for (const r of rows) out.set(r.content_id, [...(out.get(r.content_id) ?? []), r]);
  return out;
}

/** Status konten yang tampil di halaman pratinjau klien. Lampiran hanya terbuka untuk konten berstatus ini. */
export const CLIENT_VISIBLE_STATUSES = ["review_klien", "revisi", "disetujui", "terbit"] as const;

/**
 * Lampiran yang boleh dibuka lewat link pratinjau klien: berkas siap pakai, milik proyek dan bulan
 * link itu, dan kontennya memang sedang tampil untuk klien. Berkas proyek lain atau berkas yang
 * tidak dilampirkan ke konten tidak pernah terbuka lewat jalur ini.
 */
export function reviewFile(conn: DB, link: { project_id: number; month: string }, fileId: number): { object_key: string; mime: string } | undefined {
  return conn
    .prepare(
      `SELECT f.object_key, f.mime FROM files f JOIN content_items c ON c.id=f.content_id
       WHERE f.id=? AND f.status='ready' AND f.project_id=? AND c.project_id=? AND substr(c.publish_date,1,7)=?
         AND c.status IN (${CLIENT_VISIBLE_STATUSES.map((s) => `'${s}'`).join(",")})`,
    )
    .get(fileId, link.project_id, link.project_id, link.month) as { object_key: string; mime: string } | undefined;
}

/** Cara menampilkan lampiran di halaman: gambar dan video umum ditampilkan langsung, lainnya sebagai tautan. */
export function previewKind(mime: string): "image" | "video" | "file" {
  if (/^image\/(jpeg|png|webp|gif)$/.test(mime)) return "image";
  if (/^video\/(mp4|webm)$/.test(mime)) return "video";
  return "file";
}

/**
 * Lampiran kotak tulis (Moodboard, Pembuatan media, Model 3D) yang belum terkirim: file proyek biasa milik
 * pengunggahnya, belum ditandai moodboard dan belum dipakai fitur lain. Parameter: user_id, sesudah parameter kueri pemanggil.
 */
export const PENDING_ATTACH = `(board=0 AND uploaded_by=? AND content_id IS NULL AND drawing_id IS NULL AND pano=0
  AND NOT EXISTS (SELECT 1 FROM media_jobs j WHERE j.source_file_id=files.id OR j.file_id=files.id))`;

export const isPendingAttach = (conn: DB, id: number, projectId: number, userId: number): boolean =>
  Boolean(conn.prepare(`SELECT 1 FROM files WHERE id=? AND project_id=? AND ${PENDING_ATTACH}`).get(id, projectId, userId));
