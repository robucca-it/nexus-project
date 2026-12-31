"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { REVIEW_LINK_DAYS } from "@/lib/config";
import { db } from "@/lib/db";
import { readyFile } from "@/lib/files";
import { AiError, aiStatus, brandDirection } from "@/lib/ai";
import { createJob, mediaUsage, retrySave, syncJob } from "@/lib/media";
import { brandPrompt, mediaBrand } from "@/lib/mediaBrand";
import { TRIPO_MAX_PROMPT } from "@/lib/tripo";
import { mediaProvider } from "@/lib/mediaProvider";
import { EditPatch, writeModelEdits } from "@/lib/modelEdits";
import { addModelObject, HeightInput, madeState, MAX_PHOTO_BYTES, ObjectInput, ObjectPatch, PhotoInput, removeModelObject, resizeModelObject, writeObjectEdits } from "@/lib/modelObjects";
import { createModelShare, revokeModelShare } from "@/lib/modelShare";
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
  // Dari gambar, bentuknya mengikuti gambar itu dan Tripo tidak membaca teks, jadi brand hanya dipakai untuk model dari teks.
  const text = (str(fd, "prompt", 4000) ?? "").replace(/\r\n?/g, "\n").trim();
  const brand = !sourceFileId && aiStatus().keySet ? mediaBrand(conn, user, p.id) : null;
  let prompt = text;
  if (brand && text.length >= 3 && text.length <= TRIPO_MAX_PROMPT && !mediaUsage(conn).over) {
    try {
      const b = await brandPrompt({ kind: "model", text, brand, max: TRIPO_MAX_PROMPT }, (d) => brandDirection(d, user.id));
      if (!b.ok) err(b.error);
      else prompt = b.prompt;
    } catch (e) {
      if (e instanceof AiError) err(e.message);
      throw e;
    }
  }
  let r;
  try {
    r = await createJob(conn, store!, provider!, {
      projectId: p.id,
      userId: user.id,
      model: sourceFileId ? "tripo-i23d" : "tripo-t23d",
      variant: str(fd, "variant", 20),
      // Dari gambar, Tripo tidak memakai prompt; kolom ini jadi catatan asal model di riwayat.
      prompt: sourceFileId ? m(`Model 3D dari ${src}`, `3D model from ${src}`) : prompt,
      request: brand ? text : null,
      brandId: brand?.brandId,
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
  if (!changes.success || !modelOpen(user, fileId)) return false;
  return writeModelEdits(db(), fileId, user.id, changes.data as [number, Edit | null][]);
}

/** Model yang boleh diubah pengguna ini: GLB siap pakai di proyek WP Build. */
function modelOpen(user: Parameters<typeof canAccess>[0], fileId: unknown): boolean {
  const file = typeof fileId === "number" && Number.isSafeInteger(fileId) ? readyFile(db(), fileId) : undefined;
  return Boolean(file && file.agency === "WPB" && canAccess(user, file.agency) && /\.glb$/i.test(file.name));
}
const NO_MODEL = m("Model tidak ditemukan atau sudah dihapus.", "The model was not found or has been deleted.");

// Benda tambahan di satu model (lib/modelObjects.ts). Dipanggil penampil, jadi masukannya tidak dipercaya.
export async function addObject(fileId: number, input: unknown): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const user = await requireUser();
  if (!modelOpen(user, fileId)) return { ok: false, error: NO_MODEL };
  const o = ObjectInput.safeParse(input);
  if (!o.success) return { ok: false, error: m("Nama atau tinggi benda tidak valid.", "The object name or height is not valid.") };
  return addModelObject(db(), fileId, user.id, o.data);
}

/** Membuat benda dari satu foto lewat Tripo. Hasilnya diletakkan pemintanya di model ini begitu jadi (lib/ui/useAdded.ts). */
export async function photoObject(fileId: number, input: unknown): Promise<{ ok: true; id: number } | { ok: false; error: string }> {
  const user = await requireUser();
  if (!modelOpen(user, fileId)) return { ok: false, error: NO_MODEL };
  const o = PhotoInput.safeParse(input);
  if (!o.success) return { ok: false, error: m("Nama atau tinggi benda tidak valid.", "The object name or height is not valid.") };
  const store = objectStore(), provider = mediaProvider(), conn = db();
  if (!store || !provider) return { ok: false, error: m("Pembuatan model 3D belum aktif.", "3D generation is not enabled.") };
  const { photo, name, height, variant } = o.data;
  const projectId = conn.prepare("SELECT project_id FROM files WHERE id=?").pluck().get(fileId) as number;
  const src = conn.prepare("SELECT name, size_bytes FROM files WHERE id=? AND project_id=?").get(photo, projectId) as { name: string; size_bytes: number } | undefined;
  if (!src) return { ok: false, error: m("Foto tidak ditemukan.", "Photo not found.") };
  if (src.size_bytes > MAX_PHOTO_BYTES) return { ok: false, error: m("Foto terlalu besar (maksimal 20 MB).", "The photo is too large (maximum 20 MB).") };
  try {
    const r = await createJob(conn, store, provider, {
      projectId, userId: user.id, model: "tripo-i23d", variant, sourceFileId: photo, place: { file: fileId, name, height },
      prompt: m(`Model 3D dari ${src.name}`, `3D model from ${src.name}`),
    });
    return r.ok ? { ok: true, id: r.id } : r;
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[media]", e);
    return { ok: false, error: m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later.") };
  }
}

/** Keadaan satu permintaan benda dari foto, sekaligus memajukannya. Dipanggil berkala selama masih berjalan. */
export async function photoState(fileId: number, jobId: number) {
  const user = await requireUser();
  if (!Number.isSafeInteger(jobId) || !modelOpen(user, fileId)) return null;
  const store = objectStore(), provider = mediaProvider(), conn = db();
  const now = madeState(conn, fileId, user.id, jobId);
  if (now?.at !== "busy" || !store || !provider) return now ?? null;
  // Setelah menjawab: menyimpan hasilnya bisa lama, dan browser menahan penyimpanan lain selama satu aksi belum dijawab.
  after(() => syncJob(conn, store, provider, jobId).catch((e) => console.error("[media] sinkron gagal:", e)));
  return now;
}

export async function resizeObject(fileId: number, id: number, height: unknown): Promise<boolean> {
  const user = await requireUser();
  const h = HeightInput.safeParse(height);
  return h.success && Number.isSafeInteger(id) && modelOpen(user, fileId) && resizeModelObject(db(), fileId, user.id, id, h.data);
}

export async function removeObject(fileId: number, id: number): Promise<boolean> {
  const user = await requireUser();
  if (!Number.isSafeInteger(id) || !modelOpen(user, fileId)) return false;
  removeModelObject(db(), fileId, id); // sudah dihapus orang lain: hasilnya sama
  return true;
}

export async function saveObjectEdits(fileId: number, patch: unknown): Promise<boolean> {
  const user = await requireUser();
  const changes = ObjectPatch.safeParse(patch);
  if (!changes.success || !modelOpen(user, fileId)) return false;
  writeObjectEdits(db(), fileId, user.id, changes.data as [number, Edit | null][]);
  return true;
}

/** Proyek dan model dari formulir tautan klien; kembali ke model yang sama sesudahnya. */
async function shareGate(fd: FormData) {
  const user = await requireUser();
  const projectId = intOrNull(fd, "project_id"), fileId = intOrNull(fd, "file_id") ?? 0;
  const p = projectId ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(projectId) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  const back = (kind: "ok" | "err", msg: string): never => redirect(`/projects/${p.id}/model?f=${fileId}&${kind}=${encodeURIComponent(msg)}`);
  return { projectId: p.id, fileId, back };
}

export async function shareModel(fd: FormData) {
  const { projectId, fileId, back } = await shareGate(fd);
  const r = createModelShare(db(), projectId, fileId);
  back(r.ok ? "ok" : "err", r.ok ? m(`Tautan klien dibuat dan berlaku ${REVIEW_LINK_DAYS} hari.`, `Client link created and valid for ${REVIEW_LINK_DAYS} days.`) : r.error);
}

export async function unshareModel(fd: FormData) {
  const { projectId, fileId, back } = await shareGate(fd);
  const ok = revokeModelShare(db(), projectId, fileId);
  back(ok ? "ok" : "err", ok ? m("Tautan klien dicabut.", "Client link revoked.") : m("Tidak ada tautan klien yang aktif.", "There is no active client link."));
}
