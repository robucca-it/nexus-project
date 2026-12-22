import "server-only";
// Foto dokumentasi invoice untuk PDF: diambil dari object storage satu per satu, lalu dikecilkan jadi JPEG
// (pdfkit tidak membaca WebP, dan foto HP asli membuat PDF puluhan MB).
import sharp from "sharp";
import type { DB } from "./db.ts";
import type { PdfPhoto } from "./pdfRender.ts";
import type { ObjectStore } from "./storage.ts";

const MAX_SOURCE_BYTES = 40 * 1024 * 1024;

export async function loadPhotos(conn: DB, store: ObjectStore | null, fileIds: number[]): Promise<PdfPhoto[]> {
  const out: PdfPhoto[] = [];
  for (const id of fileIds) {
    let img: PdfPhoto = null;
    try {
      const f = conn.prepare("SELECT object_key, size FROM files WHERE id=? AND mime IN ('image/jpeg','image/png','image/webp')").get(id) as { object_key: string; size: number } | undefined;
      const raw = f && store && f.size <= MAX_SOURCE_BYTES ? await store.get(f.object_key) : null;
      if (raw) img = await sharp(raw).rotate().resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 80 }).toBuffer();
    } catch (e) {
      console.error("[pdf foto]", id, e);
    }
    out.push(img);
  }
  return out;
}
