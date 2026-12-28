"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { readyFile } from "@/lib/files";
import { createJob, retrySave } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { EditPatch, writeModelEdits } from "@/lib/modelEdits";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";
import type { Edit } from "@/lib/ui/edit3d";
import { m } from "@/lib/i18n";

/**
 * Model 3D dari teks, atau dari satu gambar proyek bila dipilih, lewat Tripo. Hanya proyek WP Build (sama dengan halaman Model 3D).
 * Hasilnya (GLB) disimpan sebagai berkas proyek oleh lib/media.ts, jadi otomatis muncul di daftar model.
 */
export async function generate3d(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const p = projectId ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(projectId) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  const path = `/projects/${p.id}/model`;
  const err = (msg: string): never => redirect(`${path}?err=${encodeURIComponent(msg)}`);

  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) err(m("Pembuatan model 3D belum aktif.", "3D generation is not enabled."));
  const conn = db();
  const sourceFileId = intOrNull(fd, "source_file_id");
  const src = sourceFileId ? (conn.prepare("SELECT name FROM files WHERE id=? AND project_id=?").pluck().get(sourceFileId, p.id) as string | undefined) : undefined;
  if (sourceFileId && !src) err(m("Gambar tidak ditemukan.", "Image not found."));
  let r;
  try {
    r = await createJob(conn, store!, provider!, {
      projectId: p.id,
      userId: user.id,
      model: sourceFileId ? "tripo-i23d" : "tripo-t23d",
      variant: str(fd, "variant", 20),
      // Dari gambar, Tripo tidak memakai prompt; kolom ini jadi catatan asal model di riwayat.
      prompt: sourceFileId ? m(`Model 3D dari ${src}`, `3D model from ${src}`) : str(fd, "prompt", 4000),
      sourceFileId: sourceFileId ?? null,
    });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[media]", e);
    err(m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
  if (!r!.ok) err(r!.error);
  redirect(path);
}

/** Simpan ulang model yang sudah jadi di Tripo tetapi gagal disimpan (lib/media.ts `retrySave`). */
export async function retryModel(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id");
  const p = projectId ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(projectId) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  const path = `/projects/${p.id}/model`;
  const r = retrySave(db(), intOrNull(fd, "job_id") ?? 0, p.id, user.id);
  redirect(r.ok ? path : `${path}?err=${encodeURIComponent(r.error)}`);
}

/** Menyimpan perubahan warna dan letak benda di satu model (lib/modelEdits.ts). Dipanggil penampil setiap kali benda diubah. */
export async function saveModelEdits(fileId: number, patch: unknown): Promise<boolean> {
  const user = await requireUser();
  const changes = EditPatch.safeParse(patch);
  const file = Number.isSafeInteger(fileId) ? readyFile(db(), fileId) : undefined;
  if (!changes.success || !file || file.agency !== "WPB" || !canAccess(user, file.agency) || !/\.glb$/i.test(file.name)) return false;
  return writeModelEdits(db(), fileId, user.id, changes.data as [number, Edit | null][]);
}
