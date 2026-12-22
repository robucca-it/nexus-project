import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { previewKind, readyFile } from "@/lib/files";
import { objectStore, StoreError } from "@/lib/storage";
import { m } from "@/lib/i18n";

// Unduh berkas proyek: cek login dan divisi, lalu alihkan ke URL bertanda tangan yang berlaku
// beberapa menit. Isi berkas dikirim langsung oleh object storage, tidak lewat server ini.
const VIDEO_URL_SEC = 3600; // video diputar bertahap di halaman (mis. hasil Generate): URL 5 menit bisa habis di tengah pemutaran

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return new Response(null, { status: 302, headers: { Location: "/login" } });
  const id = Number((await ctx.params).id);
  const f = Number.isSafeInteger(id) && id > 0 ? readyFile(db(), id) : undefined;
  // Berkas divisi lain dijawab sama dengan berkas yang tidak ada.
  if (!f || !canAccess(user, f.agency)) return new Response(m("File tidak ditemukan.", "File not found."), { status: 404 });
  const store = objectStore();
  if (!store) return new Response(m("Penyimpanan belum aktif.", "Storage is not enabled."), { status: 503 });
  try {
    return new Response(null, { status: 302, headers: { Location: await store.presignGet(f.object_key, previewKind(f.mime) === "video" ? VIDEO_URL_SEC : undefined), "Cache-Control": "no-store" } });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[berkas]", e);
    return new Response(m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."), { status: 502 });
  }
}
