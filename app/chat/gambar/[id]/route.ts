import { currentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { imageFor } from "@/lib/teamImages";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Gambar chat: cek login dan akses ruangnya, lalu alihkan ke URL bertanda tangan beberapa menit.
// ?kecil=1 = versi kecil untuk bubble (bila ada).
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const id = Number((await ctx.params).id);
  const img = Number.isSafeInteger(id) && id > 0 ? imageFor(db(), user, id) : null;
  // Gambar di ruang yang tertutup baginya dijawab sama dengan gambar yang tidak ada.
  if (!img) return new Response(m("Gambar tidak ditemukan.", "Image not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  const key = new URL(req.url).searchParams.has("kecil") ? img.thumb_key ?? img.object_key : img.object_key;
  try {
    return new Response(null, { status: 302, headers: { Location: await store.presignGet(key), "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[chat]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
