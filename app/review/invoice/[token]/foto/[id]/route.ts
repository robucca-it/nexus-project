import { db } from "@/lib/db";
import { sharedPhotoKey } from "@/lib/invoices";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Satu foto dokumentasi invoice untuk KLIEN lewat link bertoken (tanpa login). Hanya foto yang
// dipilih di invoice itu; id berkas lain dan token mati dijawab 404 yang sama.
export async function GET(_req: Request, ctx: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await ctx.params;
  const key = /^\d{1,12}$/.test(id) ? sharedPhotoKey(db(), token, Number(id)) : null;
  if (!key) return new Response(m("File tidak ditemukan.", "File not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  try {
    const url = await store.presignGet(key);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[berkas]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
