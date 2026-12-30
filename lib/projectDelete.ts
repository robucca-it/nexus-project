// Hapus proyek secara permanen beserta semua data turunannya.
//
// Urutan sengaja dibuat supaya kegagalan di tengah jalan tetap aman dan bisa diulang:
// 1. Semua link publik (pratinjau konten, gambar kerja, model 3D, tur 360) dicabut lebih dulu, jadi klien
//    langsung kehilangan akses walau langkah berikutnya gagal.
// 2. Berkas dan gambar chat proyek dihapus satu per satu lewat removeFile/removeTeamImage (objek di bucket dulu, baru barisnya). Bila
//    storage putus, proses berhenti dan berkas yang tersisa tetap tercatat; tekan hapus lagi.
// 3. Satu transaksi: biaya generate media dipindah ke media_spend_carry (pagu bulan itu tidak
//    "kembali"), lead yang menunjuk proyek ini dilepas, lalu baris proyek dihapus. Tabel lain
//    (tugas, konten, RAB, moodboard, gambar kerja, presentasi, asisten, riwayat generate, dst.)
//    ikut terhapus lewat ON DELETE CASCADE di schema.sql.
// Klien proyek tidak ikut dihapus: bisa dipakai proyek lain.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { removeFile } from "./files.ts";
import { removeTeamImage } from "./teamImages.ts";
import { ACTIVE, COUNTED } from "./media.ts";
import type { ObjectStore } from "./storage.ts";
import { m } from "./i18n.ts";

/** Yang boleh menghapus: admin (divisi proyeknya diperiksa terpisah lewat canTouch/canAccess). */
export function mayDeleteProject(u: { role: string }): boolean {
  return u.role === "admin";
}

/** Ringkasan yang ditampilkan sebelum menghapus, supaya orang tahu apa yang hilang. */
export type DeleteSummary = { label: string; n: number }[];

const COUNTS: [label: string, sql: string][] = [
  [m("tugas", "task(s)"), "SELECT COUNT(*) FROM tasks WHERE project_id=@id"],
  [m("berkas", "file(s)"), "SELECT COUNT(*) FROM files WHERE project_id=@id"],
  [m("konten", "content item(s)"), "SELECT COUNT(*) FROM content_items WHERE project_id=@id"],
  [m("laporan", "report(s)"), "SELECT COUNT(*) FROM reports WHERE project_id=@id"],
  [m("baris RAB", "BOQ item(s)"), "SELECT COUNT(*) FROM rab_items i JOIN rab_sections s ON s.id=i.section_id WHERE s.project_id=@id"],
  [m("pembelian", "purchase(s)"), "SELECT COUNT(*) FROM purchases WHERE project_id=@id"],
  [m("catatan moodboard", "moodboard note(s)"), "SELECT COUNT(*) FROM moodboard_notes WHERE project_id=@id"],
  [m("gambar kerja", "drawing(s)"), "SELECT COUNT(*) FROM drawings WHERE project_id=@id"],
  [m("presentasi", "presentation(s)"), "SELECT COUNT(*) FROM decks WHERE project_id=@id"],
  [m("percakapan Sora", "Sora conversation(s)"), "SELECT COUNT(*) FROM assistant_chats WHERE project_id=@id"],
  [m("gambar chat", "chat image(s)"), "SELECT COUNT(*) FROM team_images WHERE project_id=@id AND message_id IS NOT NULL"],
  [m("riwayat pembuatan media", "media job(s)"), "SELECT COUNT(*) FROM media_jobs WHERE project_id=@id"],
  [m("tautan klien", "client link(s)"), `SELECT (SELECT COUNT(*) FROM review_links WHERE project_id=@id AND revoked=0 AND expires_at > datetime('now'))
                       + (SELECT COUNT(*) FROM drawings WHERE project_id=@id AND share_token IS NOT NULL AND share_expires_at > datetime('now'))
                       + (SELECT COUNT(*) FROM tour_shares WHERE project_id=@id AND expires_at > datetime('now'))
                       + (SELECT COUNT(*) FROM model_shares s JOIN files f ON f.id=s.file_id WHERE f.project_id=@id AND s.expires_at > datetime('now'))`],
];

/** Jumlah data per jenis yang akan ikut terhapus (hanya jenis yang ada isinya). */
export function deleteSummary(conn: DB, projectId: number): DeleteSummary {
  return COUNTS.map(([label, sql]) => ({ label, n: conn.prepare(sql).pluck().get({ id: projectId }) as number })).filter((r) => r.n > 0);
}

/** Hanya huruf dan angka yang dibandingkan: tanda baca di judul (–, “ ”, ·) sulit diketik di HP. */
const plain = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || s.trim();

/** Nama proyek yang diketik cocok dengan judulnya, tanpa peka huruf besar/kecil, spasi, dan tanda baca. */
export function nameMatches(typed: unknown, title: string): boolean {
  return typeof typed === "string" && typed.trim() !== "" && plain(typed) === plain(title);
}

export type DeleteResult = { ok: true; code: string; title: string } | { ok: false; error: string };

/**
 * Hapus proyek. Pemanggil sudah memastikan user berwenang. `store` null = penyimpanan berkas tidak
 * aktif; proyek tanpa berkas tetap bisa dihapus. Melempar StoreError bila bucket tidak bisa
 * dihubungi saat menghapus berkas (link publik sudah dicabut; aman diulang).
 */
export async function deleteProject(conn: DB, store: ObjectStore | null, projectId: number, typedName: unknown): Promise<DeleteResult> {
  const p = conn.prepare("SELECT code, title FROM projects WHERE id=?").get(projectId) as { code: string; title: string } | undefined;
  if (!p) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
  if (!nameMatches(typedName, p.title)) return { ok: false, error: m("Nama yang diketik tidak cocok dengan nama proyek. Proyek tidak dihapus.", "The name you typed does not match the project name. The project was not deleted.") };
  // Job yang masih berjalan akan menyimpan hasilnya ke proyek ini; tunggu atau batalkan dulu.
  const activeJobs = () => conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE project_id=? AND status IN ${ACTIVE}`).pluck().get(projectId) as number;
  const busy = (n: number): DeleteResult => ({ ok: false, error: m(`Masih ada ${n} pembuatan media yang berjalan. Tunggu atau batalkan terlebih dahulu, lalu hapus kembali.`, `Media generation is still running (${n}). Wait for it to finish or cancel it, then delete again.`) });
  if (activeJobs() > 0) return busy(activeJobs());
  const fileIds = () => conn.prepare("SELECT id FROM files WHERE project_id=? ORDER BY id").pluck().all(projectId) as number[];
  const chatImageIds = () => conn.prepare("SELECT id FROM team_images WHERE project_id=? ORDER BY id").pluck().all(projectId) as number[];
  if (!store && fileIds().length + chatImageIds().length > 0) return { ok: false, error: m("Penyimpanan belum aktif, sehingga file tidak dapat dibersihkan. Proyek tidak dihapus.", "Storage is not enabled, so the files cannot be removed. The project was not deleted.") };

  conn.transaction(() => {
    conn.prepare("UPDATE review_links SET revoked=1 WHERE project_id=?").run(projectId);
    conn.prepare("UPDATE drawings SET share_token=NULL, share_expires_at=NULL WHERE project_id=?").run(projectId);
    conn.prepare("DELETE FROM tour_shares WHERE project_id=?").run(projectId);
    conn.prepare("DELETE FROM model_shares WHERE file_id IN (SELECT id FROM files WHERE project_id=?)").run(projectId);
  })();

  for (const id of fileIds()) await removeFile(conn, store!, id);
  for (const id of chatImageIds()) await removeTeamImage(conn, store!, id);

  return conn.transaction((): DeleteResult => {
    // Unggahan baru yang masuk selama berkas dibersihkan: jangan tinggalkan objeknya tanpa catatan.
    if (fileIds().length + chatImageIds().length > 0)
      return { ok: false, error: m("Ada file baru yang masuk saat proyek sedang dihapus. Hapus sekali lagi.", "A new file was added while the project was being deleted. Delete it once more.") };
    if (activeJobs() > 0) return busy(activeJobs());
    conn
      .prepare(
        `INSERT INTO media_spend_carry (month, kind, jobs, est_usd)
         SELECT strftime('%Y-%m', created_at, '+7 hours'), kind, COUNT(*), SUM(est_usd)
         FROM media_jobs WHERE project_id=? AND status IN ${COUNTED} GROUP BY 1, 2
         ON CONFLICT(month, kind) DO UPDATE SET jobs=jobs+excluded.jobs, est_usd=est_usd+excluded.est_usd`,
      )
      .run(projectId);
    conn.prepare("UPDATE leads SET project_id=NULL WHERE project_id=?").run(projectId);
    conn.prepare("DELETE FROM team_reads WHERE room=?").run(`p${projectId}`);
    conn.prepare("DELETE FROM projects WHERE id=?").run(projectId);
    return { ok: true, code: p.code, title: p.title };
  }).immediate();
}
