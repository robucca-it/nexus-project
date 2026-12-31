import { db } from "@/lib/db";
import { objectFile } from "@/lib/modelObjects";
import { findSharedModel } from "@/lib/modelShare";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// File model untuk KLIEN lewat link bertoken (tanpa login). Hanya model di balik token itu, dan `?b=` = satu benda
// tambahan di model itu; token mati dijawab 404.
export async function GET(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const model = findSharedModel(db(), (await ctx.params).token);
  if (!model) return new Response(m("File tidak ditemukan.", "File not found."), { status: 404 });
  const b = new URL(req.url).searchParams.get("b");
  const key = b === null ? model.object_key : /^\d{1,15}$/.test(b) ? objectFile(db(), model.file_id, Number(b)) : undefined;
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
