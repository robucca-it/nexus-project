import { currentUser } from "@/lib/auth";
import { DOC_CHUNK_BYTES } from "@/lib/briefFiles";
import { getBrand } from "@/lib/brands";
import { db } from "@/lib/db";
import { DocError, DocGone, docDir, writeChunk } from "@/lib/docFiles";
import { m } from "@/lib/i18n";

// Satu potongan file untuk "Isi dari dokumen": PUT ?id=&at=<byte awal>&total=<ukuran file>, isi mentah.
// Jawaban JSON: { id, size } atau { error }; 410 = mulai lagi dari awal.

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const brandId = Number((await params).id);
  const brand = Number.isSafeInteger(brandId) ? getBrand(db(), user, brandId) : null;
  if (!brand) return fail(404, m("Brand tidak ditemukan.", "Brand not found."));
  if (brand.archived_at) return fail(400, m("Brand ini sudah diarsipkan.", "This brand is archived."));
  const length = Number(req.headers.get("content-length"));
  if (!req.body || !(length > 0) || length > DOC_CHUNK_BYTES) return fail(400, m("Permintaan tidak valid.", "Invalid request."));
  const q = new URL(req.url).searchParams;
  try {
    return Response.json(await writeChunk(await docDir(), { userId: user.id, brandId }, { id: q.get("id"), at: Number(q.get("at")), total: Number(q.get("total")) }, req.body));
  } catch (e) {
    if (e instanceof DocGone) return fail(410, e.message);
    if (e instanceof DocError) return fail(400, e.message);
    console.error("[unggah dokumen]", e);
    return fail(500, m("Unggahan terputus. Coba lagi.", "The upload was interrupted. Try again."));
  }
}
