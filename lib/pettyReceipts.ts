// Bukti (foto nota/struk atau PDF) untuk catatan petty cash. Isinya di object storage, sama seperti
// berkas proyek (lib/files.ts), tetapi tabelnya terpisah karena catatan petty cash sering tanpa proyek.
// Alur dan aturannya mengikuti lib/files.ts: beginReceipt (baris 'pending' + URL unggah) -> browser PUT
// langsung ke bucket -> finishReceipt (cek objeknya ada dan ukurannya cocok). Baris 'pending' tidak
// dihapus saat gagal; disapu sweepStaleReceipts setelah sehari, bersama objeknya bila ada.
import { randomBytes } from "node:crypto";
import type { DB } from "./db.ts";
import type { ObjectStore, PutTarget } from "./storage.ts";
import { cleanFileName, cleanMime } from "./files.ts";
import { fmtBytes } from "./util.ts";
import { m } from "./i18n.ts";

export const MAX_RECEIPT_BYTES = 15 * 1024 * 1024;
export const MAX_RECEIPTS = 5;
/** Foto dari HP (termasuk HEIC iPhone) atau PDF. */
export const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf";
const RECEIPT_MIME = /^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/;

export type Receipt = { id: number; entry_id: number; name: string; mime: string; size_bytes: number };

export async function beginReceipt(
  conn: DB, store: ObjectStore, p: { entryId: number; userId: number; name: unknown; mime: unknown; size: unknown },
): Promise<{ ok: true; id: number; put: PutTarget } | { ok: false; error: string }> {
  const agency = conn.prepare("SELECT agency FROM petty_cash WHERE id=?").pluck().get(p.entryId) as string | undefined;
  if (!agency) return { ok: false, error: m("Transaksi tidak ditemukan.", "Transaction not found.") };
  const name = cleanFileName(p.name);
  if (!name) return { ok: false, error: m("Nama file tidak valid.", "Invalid file name.") };
  if (typeof p.size !== "number" || !Number.isSafeInteger(p.size) || p.size <= 0) return { ok: false, error: m("File kosong.", "The file is empty.") };
  if (p.size > MAX_RECEIPT_BYTES) return { ok: false, error: m(`Ukuran file melebihi batas (maksimal ${fmtBytes(MAX_RECEIPT_BYTES)}).`, `The file is too large (maximum ${fmtBytes(MAX_RECEIPT_BYTES)}).`) };
  const mime = cleanMime(p.mime);
  if (!RECEIPT_MIME.test(mime)) return { ok: false, error: m("Bukti harus berupa foto (JPG, PNG, WebP, HEIC) atau PDF.", "Receipts must be a photo (JPG, PNG, WebP, HEIC) or PDF.") };
  // Yang dihitung: bukti siap pakai + unggahan yang masih mungkin berjalan (URL unggah berlaku 1 jam).
  const n = conn
    .prepare("SELECT COUNT(*) FROM petty_receipts WHERE entry_id=? AND (status='ready' OR created_at >= datetime('now','-1 hour'))")
    .pluck().get(p.entryId) as number;
  if (n >= MAX_RECEIPTS) return { ok: false, error: m(`Maksimal ${MAX_RECEIPTS} bukti per catatan.`, `Up to ${MAX_RECEIPTS} receipts per transaction.`) };
  // Kunci acak: tidak bisa ditebak dan tidak memuat nama asli.
  const key = `petty/${agency}/${randomBytes(16).toString("hex")}`;
  const put = await store.presignPut(key, { mime, filename: name });
  const id = conn
    .prepare("INSERT INTO petty_receipts (entry_id, name, object_key, mime, size_bytes, uploaded_by) VALUES (?,?,?,?,?,?)")
    .run(p.entryId, name, key, mime, p.size, p.userId).lastInsertRowid;
  return { ok: true, id: Number(id), put };
}

/** Konfirmasi unggahan (aman diulang). Melempar StoreError bila storage tidak bisa dihubungi. */
export async function finishReceipt(conn: DB, store: ObjectStore, id: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = conn.prepare("SELECT object_key, size_bytes, status FROM petty_receipts WHERE id=?").get(id) as
    | { object_key: string; size_bytes: number; status: string } | undefined;
  if (!r) return { ok: false, error: m("Bukti tidak ditemukan.", "Receipt not found.") };
  if (r.status === "ready") return { ok: true };
  const head = await store.head(r.object_key);
  if (!head) return { ok: false, error: m("File belum tersimpan di penyimpanan. Unggah kembali.", "The file has not reached storage. Upload it again.") };
  if (head.size !== r.size_bytes) {
    await store.remove(r.object_key);
    return { ok: false, error: m("Ukuran file tidak sesuai. Unggah kembali.", "The file size does not match. Upload it again.") };
  }
  conn.prepare("UPDATE petty_receipts SET status='ready' WHERE id=? AND status='pending'").run(id);
  return { ok: true };
}

/** Hapus satu bukti: objek dulu, baru barisnya (bila storage gagal, baris tetap ada untuk dicoba lagi). */
export async function removeReceipt(conn: DB, store: ObjectStore, id: number): Promise<boolean> {
  const key = conn.prepare("SELECT object_key FROM petty_receipts WHERE id=?").pluck().get(id) as string | undefined;
  if (!key) return false;
  await store.remove(key);
  conn.prepare("DELETE FROM petty_receipts WHERE id=?").run(id);
  return true;
}

/**
 * Hapus catatan beserta semua buktinya. Objek dihapus dulu; bila storage gagal di tengah jalan
 * (StoreError), catatan dan bukti yang tersisa tetap ada sehingga bisa dicoba lagi.
 * `store` boleh null hanya bila catatan itu tidak punya bukti sama sekali.
 */
export async function deleteEntryWithReceipts(conn: DB, store: ObjectStore | null, entryId: number): Promise<{ ok: true } | { ok: false; error: string }> {
  const ids = conn.prepare("SELECT id FROM petty_receipts WHERE entry_id=?").pluck().all(entryId) as number[];
  if (ids.length > 0 && !store) return { ok: false, error: m("Penyimpanan belum aktif, sehingga bukti tidak dapat dihapus.", "Storage is not enabled, so the receipt cannot be deleted.") };
  for (const id of ids) await removeReceipt(conn, store!, id);
  conn.prepare("DELETE FROM petty_cash WHERE id=?").run(entryId);
  return { ok: true };
}

export async function sweepStaleReceipts(conn: DB, store: ObjectStore, limit = 20): Promise<number> {
  const ids = conn
    .prepare("SELECT id FROM petty_receipts WHERE status='pending' AND created_at < datetime('now','-1 day') ORDER BY id LIMIT ?")
    .pluck().all(limit) as number[];
  let n = 0;
  for (const id of ids) {
    try {
      if (await removeReceipt(conn, store, id)) n++;
    } catch (e) {
      console.error(`[petty] gagal membersihkan bukti ${id}:`, e);
    }
  }
  return n;
}

/** Bukti siap pakai untuk beberapa catatan sekaligus (urut unggah). */
export function receiptsFor(conn: DB, entryIds: number[]): Map<number, Receipt[]> {
  const out = new Map<number, Receipt[]>();
  if (entryIds.length === 0) return out;
  const rows = conn
    .prepare(`SELECT id, entry_id, name, mime, size_bytes FROM petty_receipts
      WHERE status='ready' AND entry_id IN (SELECT value FROM json_each(?)) ORDER BY id`)
    .all(JSON.stringify(entryIds)) as Receipt[];
  for (const r of rows) out.set(r.entry_id, [...(out.get(r.entry_id) ?? []), r]);
  return out;
}

/** Bukti siap pakai + divisi catatannya (untuk cek akses sebelum unduh). */
export function readyReceipt(conn: DB, id: number): { object_key: string; agency: string; mime: string; name: string } | undefined {
  return conn
    .prepare("SELECT r.object_key, e.agency, r.mime, r.name FROM petty_receipts r JOIN petty_cash e ON e.id=r.entry_id WHERE r.id=? AND r.status='ready'")
    .get(id) as { object_key: string; agency: string; mime: string; name: string } | undefined;
}

/** Catatan pemilik bukti ini (siap pakai atau belum), untuk cek hak ubah. */
export function receiptEntry(conn: DB, id: number): number | undefined {
  return conn.prepare("SELECT entry_id FROM petty_receipts WHERE id=?").pluck().get(id) as number | undefined;
}
