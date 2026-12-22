import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { readyReceipt } from "@/lib/pettyReceipts";
import { contentDisposition, objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Bukti petty cash: cek login dan divisi, lalu alihkan ke URL bertanda tangan beberapa menit. Objeknya tersimpan
// sebagai unduhan (Content-Disposition: attachment); <img> tetap menampilkannya, tetapi bingkai PDF tidak.
// Karena itu ?lihat=1 untuk PDF mengirim isinya lewat server ini sebagai "inline" (maksimal MAX_RECEIPT_BYTES).
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const id = Number((await ctx.params).id);
  const r = Number.isSafeInteger(id) && id > 0 ? readyReceipt(db(), id) : undefined;
  // Bukti divisi lain dijawab sama dengan bukti yang tidak ada.
  if (!r || !canAccess(user, r.agency)) return new Response(m("Bukti tidak ditemukan.", "Receipt not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  try {
    if (r.mime === "application/pdf" && new URL(req.url).searchParams.has("lihat")) {
      const body = await store.get(r.object_key);
      if (!body) return new Response(m("Bukti tidak ditemukan.", "Receipt not found."), { status: 404 });
      return new Response(body as BodyInit, {
        headers: {
          "Content-Type": "application/pdf", "Content-Disposition": contentDisposition(r.name, "inline"),
          "X-Content-Type-Options": "nosniff", "X-Frame-Options": "SAMEORIGIN", "Cache-Control": "private, no-store",
        },
      });
    }
    return new Response(null, { status: 302, headers: { Location: await store.presignGet(r.object_key), "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[petty]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
