import { findActiveLink } from "@/lib/content";
import { db } from "@/lib/db";
import { previewKind, reviewFile } from "@/lib/files";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Lampiran konten untuk KLIEN lewat link pratinjau (tanpa login). Yang terbuka hanya berkas yang
// dilampirkan ke konten yang sedang tampil di link itu; token yang dicabut atau kedaluwarsa menutup
// semuanya. Isi berkas dikirim langsung oleh object storage lewat URL bertanda tangan.
const VIDEO_URL_SEC = 3600; // video diputar bertahap: URL 5 menit bisa habis di tengah pemutaran

export async function GET(_req: Request, ctx: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await ctx.params;
  const conn = db();
  const link = findActiveLink(conn, token);
  const fileId = Number(id);
  const f = link && Number.isSafeInteger(fileId) && fileId > 0 ? reviewFile(conn, link, fileId) : undefined;
  // Link mati, berkas tidak ada, dan berkas di luar link dijawab sama.
  if (!f) return new Response(m("File tidak ditemukan.", "File not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  try {
    const url = await store.presignGet(f.object_key, previewKind(f.mime) === "video" ? VIDEO_URL_SEC : undefined);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[berkas]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
