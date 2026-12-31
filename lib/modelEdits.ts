// Perubahan warna dan letak benda di model 3D. Disimpan per benda, terpisah dari file GLB-nya, supaya dua orang yang
// mengubah benda berbeda tidak saling menimpa dan setiap perubahan bisa dikembalikan ke desain aslinya.
import { z } from "zod";
import type { DB } from "./db.ts";
import type { Edit, Edits } from "./ui/edit3d.ts";

const MAX_ROWS = 5000; // jauh di atas jumlah benda satu bangunan; menahan tabel ini membengkak
const MAX_ITEM = 65_535; // batas nomor benda di katalog model (lib/ui/benda3d.ts)
const metres = z.number().min(-1000).max(1000);
export const EditInput = z.strictObject({
  move: z.tuple([metres, metres, metres, z.number().min(-3.1417).max(3.1417)]).optional(),
  paint: z.array(z.tuple([z.string().max(200), z.string().regex(/^#[0-9a-f]{6}$/i), z.boolean()])).min(1).max(300).optional(),
}).refine((e) => e.move !== undefined || e.paint !== undefined);
/** Daftar perubahan dari browser: null = benda itu kembali seperti di file desain. */
export const EditPatch = z.array(z.tuple([z.number().int().min(1).max(MAX_ITEM), EditInput.nullable()])).min(1).max(2000);

export function readModelEdits(conn: DB, fileId: number): Edits {
  const out: Edits = {};
  for (const r of conn.prepare("SELECT item, edit FROM model_edits WHERE file_id=?").all(fileId) as { item: number; edit: string }[]) {
    try {
      const e = EditInput.safeParse(JSON.parse(r.edit));
      if (e.success) out[r.item] = e.data as Edit;
    } catch { /* baris rusak dilewati: bendanya tampil seperti di file desain */ }
  }
  return out;
}

/** false = ditolak karena melebihi batas; tidak ada yang tersimpan. */
export function writeModelEdits(conn: DB, fileId: number, userId: number, patch: [number, Edit | null][]): boolean {
  const put = conn.prepare(`INSERT INTO model_edits (file_id, item, edit, updated_by) VALUES (?,?,?,?)
    ON CONFLICT(file_id, item) DO UPDATE SET edit=excluded.edit, updated_by=excluded.updated_by, updated_at=datetime('now')`);
  const drop = conn.prepare("DELETE FROM model_edits WHERE file_id=? AND item=?");
  const full = new Error("penuh");
  try {
    conn.transaction(() => {
      for (const [item, edit] of patch) if (edit) put.run(fileId, item, JSON.stringify(edit), userId); else drop.run(fileId, item);
      if ((conn.prepare("SELECT count(*) FROM model_edits WHERE file_id=?").pluck().get(fileId) as number) > MAX_ROWS) throw full;
    })();
    return true;
  } catch (e) {
    if (e !== full) throw e;
    return false;
  }
}
