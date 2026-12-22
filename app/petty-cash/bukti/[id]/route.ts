import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { readyReceipt } from "@/lib/pettyReceipts";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Lihat/unduh bukti petty cash: cek login dan divisi, lalu alihkan ke URL bertanda tangan beberapa menit.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const id = Number((await ctx.params).id);
  const r = Number.isSafeInteger(id) && id > 0 ? readyReceipt(db(), id) : undefined;
  // Bukti divisi lain dijawab sama dengan bukti yang tidak ada.
  if (!r || !canAccess(user, r.agency)) return new Response(m("Bukti tidak ditemukan.", "Receipt not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  try {
    return new Response(null, { status: 302, headers: { Location: await store.presignGet(r.object_key), "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[petty]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
