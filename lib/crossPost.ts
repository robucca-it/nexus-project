// Membuat konten untuk platform kedua dari caption yang sudah ditulis AI (content_items.cross_caption), lengkap dengan
// salinan visualnya. Hasilnya konten baru berstatus draf: klien tetap menyetujuinya sebelum bisa dijadwalkan.
import { randomBytes } from "node:crypto";
import { normalizeHashtags, parseCross } from "./content.ts";
import type { DB } from "./db.ts";
import { attachmentsFor, finishUpload } from "./files.ts";
import { m } from "./i18n.ts";
import { StoreError, type ObjectStore } from "./storage.ts";

type Row = { publish_date: string; pillar: string | null; idea: string; platform: string; hook: string | null; script: string | null; cta: string | null; shot_list: string | null; cross_caption: string | null };

/** Pemanggil sudah memastikan user boleh mengakses proyeknya. */
export async function crossPost(conn: DB, store: ObjectStore | null, p: { projectId: number; contentId: number; userId: number }): Promise<{ ok: true; id: number; platform: string; missing: number } | { ok: false; error: string }> {
  const made = conn.transaction(() => {
    const c = conn.prepare("SELECT publish_date, pillar, idea, platform, hook, script, cta, shot_list, cross_caption FROM content_items WHERE id=? AND project_id=?").get(p.contentId, p.projectId) as Row | undefined;
    const cross = parseCross(c?.cross_caption);
    if (!c || !cross) return null;
    // Dikosongkan di transaksi yang sama: tombol yang ditekan dua kali tidak membuat dua konten.
    conn.prepare("UPDATE content_items SET cross_caption=NULL WHERE id=?").run(p.contentId);
    const video = /reels|tiktok/i.test(cross.platform);
    const id = Number(conn.prepare(
      `INSERT INTO content_items (project_id, publish_date, platform, pillar, idea, caption, hashtags, cta, hook, script, shot_list, status, ai_generated)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'draf',1)`,
    ).run(p.projectId, c.publish_date, cross.platform, c.pillar, c.idea, cross.caption, normalizeHashtags(cross.hashtags.split(/\s+/)).join(" ") || null, c.cta, video ? c.hook : null, video ? c.script : null, c.shot_list).lastInsertRowid);
    return { id, platform: cross.platform };
  }).immediate();
  if (!made) return { ok: false, error: m("Caption untuk platform kedua tidak tersedia. Susun ulang paketnya.", "No caption for a second platform is available. Redraft the package.") };

  const files = attachmentsFor(conn, p.projectId, [p.contentId]).get(p.contentId) ?? [];
  const keyOf = conn.prepare("SELECT object_key FROM files WHERE id=?").pluck();
  let copied = 0;
  // Berurutan: urutan lampiran menentukan urutan carousel. Barisnya dicatat 'pending' dulu seperti unggahan biasa,
  // jadi salinan yang gagal di tengah jalan dibersihkan sweepStaleUploads.
  for (const f of store ? files : []) {
    const from = keyOf.get(f.id) as string | undefined;
    if (!from) continue;
    const key = `projects/${p.projectId}/${randomBytes(16).toString("hex")}`;
    const row = Number(conn.prepare("INSERT INTO files (project_id, name, object_key, mime, size_bytes, uploaded_by, content_id) VALUES (?,?,?,?,?,?,?)")
      .run(p.projectId, f.name, key, f.mime, f.size_bytes, p.userId, made.id).lastInsertRowid);
    try {
      if ((await store!.copy(from, key)) && (await finishUpload(conn, store!, row)).ok) copied++;
    } catch (e) {
      if (!(e instanceof StoreError)) throw e;
      console.error("[konten] lampiran belum tersalin:", e);
      break; // penyimpanan bermasalah: sisanya hampir pasti gagal juga
    }
  }
  return { ok: true, ...made, missing: files.length - copied };
}
