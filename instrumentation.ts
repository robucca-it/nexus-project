// Tugas latar belakang proses server (dipanggil Next.js sekali saat server mulai).
// 1. Jembatan WhatsApp Sora (lib/waProcess.ts), bila dinyalakan super admin.
// 2. Backup harian database ke object storage (lib/backup.ts). Tanpa S3_* tidak dijalankan;
//    backup lokal di server (cron) tidak terpengaruh.

const FIRST_CHECK_MS = 60_000;
const CHECK_EVERY_MS = 60 * 60_000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { resumeWa } = await import("@/lib/waProcess");
  resumeWa();
  const { objectStore } = await import("@/lib/storage");
  const store = objectStore();
  if (!store) return;
  const { db } = await import("@/lib/db");
  const { backupIfDue } = await import("@/lib/backup");
  // Diperiksa tiap jam; backupIfDue hanya bekerja bila hari ini (WIB) belum ada backup yang berhasil,
  // jadi backup terjadi sekali sehari tak lama setelah tengah malam, dan diulang tiap jam bila gagal.
  const tick = () => void backupIfDue(db(), store);
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}
