import { z } from "zod";
import { currentUser } from "@/lib/auth";
import { getBrand } from "@/lib/brands";
import { db } from "@/lib/db";
import { DriveError, listDriveFolder, parseDriveFolder } from "@/lib/gdrive";
import { m } from "@/lib/i18n";

// Isi folder Google Drive untuk "Isi dari dokumen": { link } -> { files: [{ name, link }], skipped, partial } atau { error }.
// Hanya daftarnya; file yang dipilih diunduh saat kartu disusun (../route.ts).

const fail = (status: number, error: string) => Response.json({ error }, { status });

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return fail(401, m("Sesi Anda telah berakhir. Muat ulang halaman, lalu masuk kembali.", "Your session has expired. Reload the page and sign in again."));
  if ((req.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return fail(403, m("Permintaan ditolak.", "Request denied."));
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || !getBrand(db(), user, id)) return fail(404, m("Brand tidak ditemukan.", "Brand not found."));
  const input = z.object({ link: z.string().max(2000) }).safeParse(await req.json().catch(() => null));
  const folder = input.success ? parseDriveFolder(input.data.link) : null;
  if (!folder) return fail(400, m("Link harus berupa link Google Drive.", "The link must be a Google Drive link."));
  try {
    const r = await listDriveFolder(folder);
    if (!r.files.length) return fail(400, m("Folder ini tidak berisi PDF, gambar, atau Google Docs.", "This folder contains no PDFs, images, or Google Docs."));
    return Response.json(r);
  } catch (e) {
    if (e instanceof DriveError) return fail(400, e.message);
    throw e;
  }
}
