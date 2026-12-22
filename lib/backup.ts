// Backup database ke luar server: salinan harian (gzip) ke bucket object storage yang sama
// dengan berkas proyek, di awalan backups/. Backup lokal di Droplet (cron harian) tetap ada,
// tetapi ikut hilang bila Droplet rusak atau terhapus; salinan ini tidak.
// Tidak bergantung pada Next.js supaya bisa diuji dan dipakai dari scripts/db-backup.ts.
import Database from "better-sqlite3";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import { getSetting, setSetting, type DB } from "./db.ts";
import { m, pick } from "./i18n.ts";
import type { ObjectStore } from "./storage.ts";
import { addDays, todayWIB } from "./util.ts";

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

/** Salinan harian yang disimpan. Yang lebih tua dihapus setelah backup baru berhasil. */
export const BACKUP_KEEP_DAYS = 30;
// Tanpa daftar isi bucket: setelah backup hari D, hapus kunci hari D-KEEP sampai D-KEEP-(PRUNE_SPAN-1).
// Bila app mati lebih lama dari PRUNE_SPAN hari, beberapa salinan tua tertinggal (tidak berbahaya).
const PRUNE_SPAN_DAYS = 14;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Kunci objek untuk backup satu tanggal WIB (isi: file SQLite yang di-gzip). */
export function backupKey(date: string): string {
  if (!DATE_RE.test(date)) throw new Error("Tanggal backup harus YYYY-MM-DD.");
  return `backups/db-${date}`;
}

/** "ok" bila file adalah database SQLite yang utuh; selain itu pesan masalahnya. Tidak melempar error. */
function quickCheck(file: string): string {
  try {
    const copy = new Database(file, { readonly: true });
    try {
      return String(copy.pragma("quick_check", { simple: true }));
    } finally {
      copy.close();
    }
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    // Salinan database WAL: membukanya (walau hanya-baca) membuat file -wal/-shm kosong di sebelahnya.
    for (const ext of ["-wal", "-shm"]) fs.rmSync(file + ext, { force: true });
  }
}

/**
 * Buat salinan konsisten database (aman saat app sedang menulis), periksa, gzip, unggah, lalu
 * pastikan ukuran objek di bucket sama. Backup pada tanggal yang sama menimpa yang lama.
 */
export async function runBackup(conn: DB, store: ObjectStore, now = new Date()): Promise<{ key: string; date: string; bytes: number }> {
  const date = todayWIB(now);
  const key = backupKey(date);
  const tmp = path.join(os.tmpdir(), `narta-backup-${randomBytes(8).toString("hex")}.db`);
  try {
    await conn.backup(tmp);
    const check = quickCheck(tmp);
    if (check !== "ok") throw new Error(m(`Salinan database tidak lolos pemeriksaan (${check.slice(0, 100)}).`, `The database copy failed its integrity check (${check.slice(0, 100)}).`));
    const body = await gzip(await fs.promises.readFile(tmp));
    await store.put(key, body, { mime: "application/gzip", filename: `narta-ops-${date}.db.gz` });
    const head = await store.head(key);
    if (!head || head.size !== body.length) throw new Error(m("Cadangan terunggah, tetapi ukurannya di penyimpanan tidak sesuai.", "The backup was uploaded, but its size in storage does not match."));
    for (let i = 0; i < PRUNE_SPAN_DAYS; i++) {
      // Gagal menghapus salinan tua tidak membatalkan backup yang baru berhasil.
      await store.remove(backupKey(addDays(date, -(BACKUP_KEEP_DAYS + i)))).catch(() => {});
    }
    return { key, date, bytes: body.length };
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
}

/**
 * Unduh backup satu tanggal ke file SQLite biasa. Menolak menimpa file yang sudah ada, dan
 * memeriksa hasilnya sebelum dianggap berhasil.
 */
export async function fetchBackup(store: ObjectStore, date: string, outFile: string): Promise<{ bytes: number }> {
  const gz = await store.get(backupKey(date));
  if (!gz) throw new Error(`Tidak ada backup untuk tanggal ${date}.`);
  const data = await gunzip(gz);
  await fs.promises.writeFile(outFile, data, { flag: "wx", mode: 0o600 });
  const check = quickCheck(outFile);
  if (check !== "ok") {
    await fs.promises.rm(outFile, { force: true });
    throw new Error(`Backup ${date} rusak (${check.slice(0, 100)}).`);
  }
  return { bytes: data.length };
}

const K_DATE = "backup_last_date";
const K_AT = "backup_last_at";
const K_BYTES = "backup_last_bytes";
const K_ERROR = "backup_last_error";
const K_ERROR_AT = "backup_last_error_at";

export type BackupStatus = { lastDate: string | null; lastAt: string | null; lastBytes: number | null; error: string | null; errorAt: string | null };

/** Status backup luar server untuk ditampilkan ke super admin. error terisi = percobaan TERAKHIR gagal. */
export function backupStatus(conn: DB): BackupStatus {
  const bytes = Number(getSetting(conn, K_BYTES));
  return {
    lastDate: getSetting(conn, K_DATE) ?? null,
    lastAt: getSetting(conn, K_AT) ?? null,
    lastBytes: Number.isFinite(bytes) && bytes > 0 ? bytes : null,
    error: getSetting(conn, K_ERROR) || null,
    errorAt: getSetting(conn, K_ERROR_AT) || null,
  };
}

let running = false;

/**
 * Jalankan backup bila hari ini (WIB) belum ada yang berhasil. Dipanggil berkala oleh
 * instrumentation.ts; kegagalan dicatat di settings dan dicoba lagi pada panggilan berikutnya.
 * Tidak pernah melempar error.
 */
export async function backupIfDue(conn: DB, store: ObjectStore, now = new Date()): Promise<"skipped" | "done" | "failed"> {
  if (running || getSetting(conn, K_DATE) === todayWIB(now)) return "skipped";
  running = true;
  try {
    const r = await runBackup(conn, store, now);
    setSetting(conn, K_DATE, r.date);
    setSetting(conn, K_AT, now.toISOString());
    setSetting(conn, K_BYTES, String(r.bytes));
    setSetting(conn, K_ERROR, "");
    return "done";
  } catch (e) {
    try {
      setSetting(conn, K_ERROR, (e instanceof Error ? e.message : String(e)).slice(0, 600));
      setSetting(conn, K_ERROR_AT, now.toISOString());
    } catch {
      // Database sendiri bermasalah: tidak ada tempat mencatat, cukup log proses.
    }
    console.error("[backup] gagal:", e instanceof Error ? pick(e.message, "id") : e);
    return "failed";
  } finally {
    running = false;
  }
}
