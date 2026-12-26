import { currentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { cleanFileName, previewKind, readyFile } from "@/lib/files";
import { m } from "@/lib/i18n";
import { getT } from "@/lib/i18nServer";
import { contentDisposition, objectStore, StoreError } from "@/lib/storage";
import { MAX_SVG_SOURCE_BYTES, toSvg, VectorizeError } from "@/lib/vectorize";

// Gambar proyek sebagai SVG (lib/vectorize.ts). Dibuat saat diminta dan tidak disimpan. Dipanggil dari
// tombol "Unduh SVG" (lib/ui/SvgDownload.tsx), jadi kegagalan dijawab teks untuk ditampilkan di sana.
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const t = await getT();
  const fail = (status: number, text: string) => new Response(t(text), { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda sudah berakhir. Masuk kembali.", "Your session has ended. Sign in again."));
  const id = Number((await ctx.params).id);
  const f = Number.isSafeInteger(id) && id > 0 ? readyFile(db(), id) : undefined;
  // Berkas divisi lain dijawab sama dengan berkas yang tidak ada.
  if (!f || !canAccess(user, f.agency)) return fail(404, m("File tidak ditemukan.", "File not found."));
  if (previewKind(f.mime) !== "image") return fail(415, m("Hanya gambar yang dapat diunduh sebagai SVG.", "Only images can be downloaded as SVG."));
  if (f.size_bytes > MAX_SVG_SOURCE_BYTES) return fail(413, m("Ukuran gambar terlalu besar untuk dijadikan SVG (maksimal 40 MB).", "The image is too large to convert to SVG (maximum 40 MB)."));
  const store = objectStore();
  if (!store) return fail(503, m("Penyimpanan belum aktif.", "Storage is not enabled."));
  try {
    const image = await store.get(f.object_key);
    if (!image) return fail(404, m("File tidak ditemukan.", "File not found."));
    const name = cleanFileName(`${f.name.replace(/\.[A-Za-z0-9]{1,10}$/, "")}.svg`) ?? "gambar.svg";
    return new Response(await toSvg(image), {
      headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Content-Disposition": contentDisposition(name), "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store" },
    });
  } catch (e) {
    if (e instanceof VectorizeError) return fail(422, e.message);
    console.error("[svg]", e);
    return e instanceof StoreError
      ? fail(502, m("Penyimpanan sedang mengalami gangguan.", "Storage is temporarily unavailable."))
      : fail(500, m("SVG gagal dibuat. Coba lagi.", "The SVG could not be created. Try again."));
  }
}
