// Hapus proyek secara permanen beserta semua data turunannya.
//
// Urutan sengaja dibuat supaya kegagalan di tengah jalan tetap aman dan bisa diulang:
// 1. Semua link publik (pratinjau konten, gambar kerja, tur 360) dicabut lebih dulu, jadi klien
//    langsung kehilangan akses walau langkah berikutnya gagal.
// 2. Berkas dihapus satu per satu lewat removeFile (objek di bucket dulu, baru barisnya). Bila
//    storage putus, proses berhenti dan berkas yang tersisa tetap tercatat; tekan hapus lagi.
// 3. Satu transaksi: biaya generate media dipindah ke media_spend_carry (pagu bulan itu tidak
//    "kembali"), lead yang menunjuk proyek ini dilepas, lalu baris proyek dihapus. Tabel lain
//    (tugas, konten, RAB, moodboard, gambar kerja, presentasi, asisten, riwayat generate, dst.)
//    ikut terhapus lewat ON DELETE CASCADE di schema.sql.
// Klien proyek tidak ikut dihapus: bisa dipakai proyek lain.
// Tidak bergantung pada Next.js supaya bisa diuji langsung.
import type { DB } from "./db.ts";
import { removeFile } from "./files.ts";
import { ACTIVE, COUNTED } from "./media.ts";
import type { ObjectStore } from "./storage.ts";

/** Yang boleh menghapus: admin (divisi proyeknya diperiksa terpisah lewat canTouch/canAccess). */
export function mayDeleteProject(u: { role: string }): boolean {
  return u.role === "admin";
}

/** Ringkasan yang ditampilkan sebelum menghapus, supaya orang tahu apa yang hilang. */
export type DeleteSummary = { label: string; n: number }[];

const COUNTS: [label: string, sql: string][] = [
  ["tugas", "SELECT COUNT(*) FROM tasks WHERE project_id=@id"],
  ["berkas", "SELECT COUNT(*) FROM files WHERE project_id=@id"],
  ["butir konten", "SELECT COUNT(*) FROM content_items WHERE project_id=@id"],
  ["laporan", "SELECT COUNT(*) FROM reports WHERE project_id=@id"],
  ["butir RAB", "SELECT COUNT(*) FROM rab_items i JOIN rab_sections s ON s.id=i.section_id WHERE s.project_id=@id"],
  ["pembelian", "SELECT COUNT(*) FROM purchases WHERE project_id=@id"],
  ["catatan moodboard", "SELECT COUNT(*) FROM moodboard_notes WHERE project_id=@id"],
  ["gambar kerja", "SELECT COUNT(*) FROM drawings WHERE project_id=@id"],
  ["presentasi", "SELECT COUNT(*) FROM decks WHERE project_id=@id"],
  ["percakapan asisten", "SELECT COUNT(*) FROM assistant_chats WHERE project_id=@id"],
  ["riwayat generate", "SELECT COUNT(*) FROM media_jobs WHERE project_id=@id"],
  ["link klien", `SELECT (SELECT COUNT(*) FROM review_links WHERE project_id=@id AND revoked=0 AND expires_at > datetime('now'))
                       + (SELECT COUNT(*) FROM drawings WHERE project_id=@id AND share_token IS NOT NULL AND share_expires_at > datetime('now'))
                       + (SELECT COUNT(*) FROM tour_shares WHERE project_id=@id AND expires_at > datetime('now'))`],
];

/** Jumlah data per jenis yang akan ikut terhapus (hanya jenis yang ada isinya). */
export function deleteSummary(conn: DB, projectId: number): DeleteSummary {
  return COUNTS.map(([label, sql]) => ({ label, n: conn.prepare(sql).pluck().get({ id: projectId }) as number })).filter((r) => r.n > 0);
}

/** Kode yang diketik dibandingkan tanpa peka huruf besar/kecil dan spasi di tepi. */
export function codeMatches(typed: unknown, code: string): boolean {
  return typeof typed === "string" && typed.trim().toUpperCase() === code.toUpperCase();
}

export type DeleteResult = { ok: true; code: string } | { ok: false; error: string };

/**
 * Hapus proyek. Pemanggil sudah memastikan user berwenang. `store` null = penyimpanan berkas tidak
 * aktif; proyek tanpa berkas tetap bisa dihapus. Melempar StoreError bila bucket tidak bisa
 * dihubungi saat menghapus berkas (link publik sudah dicabut; aman diulang).
 */
export async function deleteProject(conn: DB, store: ObjectStore | null, projectId: number, typedCode: unknown): Promise<DeleteResult> {
  const p = conn.prepare("SELECT code FROM projects WHERE id=?").get(projectId) as { code: string } | undefined;
  if (!p) return { ok: false, error: "Proyek tidak ditemukan." };
  if (!codeMatches(typedCode, p.code)) return { ok: false, error: `Kode yang diketik tidak sama dengan ${p.code}. Proyek tidak dihapus.` };
  // Job yang masih berjalan akan menyimpan hasilnya ke proyek ini; tunggu atau batalkan dulu.
  const activeJobs = () => conn.prepare(`SELECT COUNT(*) FROM media_jobs WHERE project_id=? AND status IN ${ACTIVE}`).pluck().get(projectId) as number;
  const busy = (n: number): DeleteResult => ({ ok: false, error: `Masih ada ${n} permintaan generate yang berjalan. Tunggu selesai atau batalkan di halaman Generate, lalu hapus lagi.` });
  if (activeJobs() > 0) return busy(activeJobs());
  const fileIds = () => conn.prepare("SELECT id FROM files WHERE project_id=? ORDER BY id").pluck().all(projectId) as number[];
  if (!store && fileIds().length > 0) return { ok: false, error: "Proyek ini punya berkas, tetapi penyimpanan berkas sedang tidak aktif, jadi berkasnya tidak bisa dibersihkan. Proyek tidak dihapus." };

  conn.transaction(() => {
    conn.prepare("UPDATE review_links SET revoked=1 WHERE project_id=?").run(projectId);
    conn.prepare("UPDATE drawings SET share_token=NULL, share_expires_at=NULL WHERE project_id=?").run(projectId);
    conn.prepare("DELETE FROM tour_shares WHERE project_id=?").run(projectId);
  })();

  for (const id of fileIds()) await removeFile(conn, store!, id);

  return conn.transaction((): DeleteResult => {
    // Unggahan baru yang masuk selama berkas dibersihkan: jangan tinggalkan objeknya tanpa catatan.
    if ((conn.prepare("SELECT COUNT(*) FROM files WHERE project_id=?").pluck().get(projectId) as number) > 0)
      return { ok: false, error: "Ada berkas baru yang diunggah saat proyek sedang dihapus. Tekan hapus sekali lagi." };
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
    return { ok: true, code: p.code };
  }).immediate();
}
