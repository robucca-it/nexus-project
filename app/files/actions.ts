"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { canTouch } from "@/lib/access";
import { db } from "@/lib/db";
import { beginUpload, finishUpload, removeFile, sweepStaleUploads } from "@/lib/files";
import { objectStore, StoreError, type PutTarget } from "@/lib/storage";
import { intOrNull } from "@/lib/util";

// Unggah berkas proyek. Isi berkas tidak lewat action ini: browser mengirimnya langsung ke
// object storage dengan URL dari requestUpload, lalu memanggil confirmUpload.
// Unggahan yang gagal atau dibatalkan tidak perlu dilaporkan: barisnya tetap 'pending' dan
// dibersihkan sweepStaleUploads (alasannya di lib/files.ts).
// Argumen datang dari browser, jadi diperlakukan sebagai input tak tepercaya.

// retry: gangguan sementara di sisi storage; permintaan yang sama boleh dicoba lagi.
type Fail = { ok: false; error: string; retry?: true };
const OFF = "Penyimpanan berkas belum aktif.";
const DOWN = "Penyimpanan berkas sedang tidak bisa dihubungi. Coba lagi sebentar lagi.";

const UploadInput = z.object({
  projectId: z.number().int().positive(),
  name: z.string().max(1000),
  mime: z.string().max(200),
  size: z.number(),
});
const idOf = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v > 0 ? v : null);

/** Gangguan storage menjadi pesan untuk user (detailnya ke log server); galat lain diteruskan. */
function storeFailure(e: unknown): Fail {
  if (!(e instanceof StoreError)) throw e;
  console.error("[berkas]", e);
  return { ok: false, error: DOWN, retry: true };
}

export async function requestUpload(input: unknown): Promise<{ ok: true; id: number; put: PutTarget } | Fail> {
  const user = await requireUser();
  const store = objectStore();
  if (!store) return { ok: false, error: OFF };
  const p = UploadInput.safeParse(input);
  if (!p.success || !canTouch(db(), user, "project", p.data.projectId)) return { ok: false, error: "Proyek tidak ditemukan." };
  // Setelah respons terkirim: bersihkan unggahan lama yang tidak pernah selesai.
  after(() => sweepStaleUploads(db(), store).catch((e) => console.error("[berkas] sapuan gagal:", e)));
  try {
    return await beginUpload(db(), store, { ...p.data, userId: user.id });
  } catch (e) {
    return storeFailure(e);
  }
}

export async function confirmUpload(fileId: unknown): Promise<{ ok: true } | Fail> {
  const user = await requireUser();
  const store = objectStore();
  if (!store) return { ok: false, error: OFF };
  const id = idOf(fileId);
  if (!canTouch(db(), user, "file", id)) return { ok: false, error: "Berkas tidak ditemukan." };
  try {
    return await finishUpload(db(), store, id!);
  } catch (e) {
    return storeFailure(e);
  }
}

export async function deleteFile(fd: FormData) {
  const user = await requireUser();
  const conn = db();
  const id = intOrNull(fd, "id");
  if (!canTouch(conn, user, "file", id)) redirect("/projects");
  const back = `/projects/${conn.prepare("SELECT project_id FROM files WHERE id=?").pluck().get(id)}`;
  const store = objectStore();
  let error: string | null = store ? null : OFF;
  if (store) {
    try {
      await removeFile(conn, store, id!);
    } catch (e) {
      error = storeFailure(e).error;
    }
  }
  if (error) redirect(`${back}?err=${encodeURIComponent(error)}#berkas`);
  revalidatePath(back);
  redirect(`${back}?ok=${encodeURIComponent("Berkas dihapus.")}#berkas`);
}
