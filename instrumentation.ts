// Tugas latar belakang proses server (dipanggil Next.js sekali saat server mulai).
// 1. Jembatan WhatsApp Sora (lib/waProcess.ts), bila dinyalakan super admin.
// 2. Insight media sosial dari Repliz (lib/social.ts), tiap 6 jam bila tersambung.
// 3. Unggahan terjadwal ke media sosial (lib/socialSchedule.ts), diperiksa tiap menit.
// 4. Komentar media sosial yang belum ditangani (lib/socialComments.ts), tiap 10 menit bila tersambung.
// 5. Backup harian database ke object storage (lib/backup.ts). Tanpa S3_* tidak dijalankan;
//    backup lokal di server (cron) tidak terpengaruh.

const FIRST_CHECK_MS = 60_000;
const CHECK_EVERY_MS = 60 * 60_000;
const MINUTE_MS = 60_000;

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { resumeWa } = await import("@/lib/waProcess");
  resumeWa();
  const { db } = await import("@/lib/db");
  const { startSync, syncDue } = await import("@/lib/social");
  const socialTick = () => {
    try {
      if (syncDue(db())) startSync(db());
    } catch (e) {
      console.error("[media sosial]", e);
    }
  };
  setTimeout(socialTick, FIRST_CHECK_MS).unref();
  setInterval(socialTick, CHECK_EVERY_MS).unref();
  const { objectStore } = await import("@/lib/storage");
  const store = objectStore();
  const { tickSchedules } = await import("@/lib/socialSchedule");
  const { refreshComments } = await import("@/lib/socialComments");
  setInterval(() => {
    try {
      void refreshComments(db());
    } catch (e) {
      console.error("[komentar]", e);
    }
  }, MINUTE_MS).unref();
  setInterval(() => {
    try {
      tickSchedules(db(), store);
    } catch (e) {
      console.error("[jadwal unggah]", e);
    }
  }, MINUTE_MS).unref();
  if (!store) return;
  const { backupIfDue } = await import("@/lib/backup");
  // Diperiksa tiap jam; backupIfDue hanya bekerja bila hari ini (WIB) belum ada backup yang berhasil,
  // jadi backup terjadi sekali sehari tak lama setelah tengah malam, dan diulang tiap jam bila gagal.
  const tick = () => void backupIfDue(db(), store);
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_EVERY_MS).unref();
}
