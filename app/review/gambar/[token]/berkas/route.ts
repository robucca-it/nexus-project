import { db } from "@/lib/db";
import { findShared } from "@/lib/drawings";
import { objectStore, StoreError } from "@/lib/storage";

// Versi yang dikirim untuk direview dari satu gambar kerja, untuk KLIEN lewat link bertoken (tanpa
// login). Tidak menerima id berkas: token hanya membuka versi itu. Token mati dijawab 404.
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const d = findShared(db(), token);
  if (!d?.version) return new Response("Berkas tidak ditemukan.", { status: 404 });
  const store = objectStore();
  if (!store) return new Response("Penyimpanan berkas belum aktif.", { status: 503 });
  try {
    const url = await store.presignGet(d.version.object_key);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[berkas]", e);
    return new Response("Penyimpanan berkas bermasalah.", { status: 502 });
  }
}
