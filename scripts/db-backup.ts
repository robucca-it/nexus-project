// Backup database ke object storage secara manual, atau ambil kembali backup satu tanggal.
// Memakai DATABASE_PATH dan S3_* yang sama seperti aplikasi. Tidak mencetak rahasia.
//
//   Backup sekarang (dari /opt/narta/app di server):
//     runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/db-backup.ts sekarang
//   Ambil backup satu tanggal ke file baru (tidak menyentuh database yang sedang dipakai):
//     runuser -u narta -- node --env-file=/etc/narta.env --experimental-strip-types scripts/db-backup.ts ambil 2026-12-14 /tmp/pulih.db
import { pick } from "../lib/i18n.ts";
import { backupKey, fetchBackup, runBackup } from "../lib/backup.ts";
import { openDb } from "../lib/db.ts";
import { createStore, storeConfigFromEnv } from "../lib/storage.ts";

const [cmd, date, out] = process.argv.slice(2);
const cfg = storeConfigFromEnv();
if (!cfg) {
  console.error("S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, atau S3_SECRET_ACCESS_KEY belum diisi atau tidak valid.");
  process.exit(1);
}
const store = createStore(cfg);

try {
  if (cmd === "sekarang") {
    const file = process.env.DATABASE_PATH;
    if (!file) throw new Error("DATABASE_PATH belum diisi.");
    const conn = openDb(file);
    const r = await runBackup(conn, store);
    conn.close();
    console.log(`OK     backup ${r.date} terunggah ke ${cfg.bucket}/${r.key} (${r.bytes} byte, gzip)`);
  } else if (cmd === "ambil" && date && out) {
    const r = await fetchBackup(store, date, out);
    console.log(`OK     ${cfg.bucket}/${backupKey(date)} ditulis ke ${out} (${r.bytes} byte) dan lolos pemeriksaan SQLite`);
  } else {
    console.error("Pakai: db-backup.ts sekarang | db-backup.ts ambil YYYY-MM-DD /path/keluaran.db");
    process.exit(1);
  }
} catch (e) {
  console.error(`GAGAL  ${e instanceof Error ? pick(e.message, "id") : String(e)}`);
  process.exit(1);
}
