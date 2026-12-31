"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { canTouch } from "@/lib/access";
import { db } from "@/lib/db";
import { beginUpload, finishUpload, isPendingAttach, removeFile, sweepStaleUploads } from "@/lib/files";
import { modelsUsing } from "@/lib/modelObjects";
import { ensureModelInfo, isGlbName } from "@/lib/model3d";
import { objectStore, StoreError, type PutTarget } from "@/lib/storage";
import { intOrNull } from "@/lib/util";
import { m } from "@/lib/i18n";

// Unggah berkas proyek. Isi berkas tidak lewat action ini: browser mengirimnya langsung ke
// object storage dengan URL dari requestUpload, lalu memanggil confirmUpload.
// Unggahan yang gagal atau dibatalkan tidak perlu dilaporkan: barisnya tetap 'pending' dan
// dibersihkan sweepStaleUploads (alasannya di lib/files.ts).
// Argumen datang dari browser, jadi diperlakukan sebagai input tak tepercaya.

// retry: gangguan sementara di sisi storage; permintaan yang sama boleh dicoba lagi.
type Fail = { ok: false; error: string; retry?: true };
const OFF = m("Penyimpanan belum aktif.", "Storage is not enabled.");
const DOWN = m("Penyimpanan tidak dapat dihubungi. Coba lagi nanti.", "Storage is unavailable. Try again later.");

const UploadInput = z.object({
  projectId: z.number().int().positive(),
  name: z.string().max(1000),
  mime: z.string().max(200),
  size: z.number(),
  // Diisi bila berkas dilampirkan ke satu butir konten proyek itu.
  contentId: z.number().int().positive().nullable().optional(),
  // true bila gambar diunggah dari halaman moodboard proyek itu.
  board: z.boolean().optional(),
  // Diisi bila berkas adalah versi baru dari satu gambar kerja proyek itu.
  drawingId: z.number().int().positive().nullable().optional(),
  // true bila diunggah dari halaman Model 3D: hanya berkas .glb yang diterima.
  model: z.boolean().optional(),
  // true bila diunggah dari halaman Tur 360: panorama (gambar) untuk tur proyek itu.
  pano: z.boolean().optional(),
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
  if (!p.success || !canTouch(db(), user, "project", p.data.projectId)) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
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
  if (!canTouch(db(), user, "file", id)) return { ok: false, error: m("File tidak ditemukan.", "File not found.") };
  try {
    const r = await finishUpload(db(), store, id!);
    // Model 3D: buat ringkasannya setelah respons terkirim supaya halaman Model dan Asisten AI langsung punya datanya.
    const f = r.ok ? (db().prepare("SELECT id, name, object_key FROM files WHERE id=?").get(id) as { id: number; name: string; object_key: string } | undefined) : undefined;
    if (f && isGlbName(f.name)) after(() => ensureModelInfo(db(), store, f).catch((e) => console.error("[model] ringkasan gagal:", e)));
    return r;
  } catch (e) {
    return storeFailure(e);
  }
}

/** Lampiran dilepas dari kotak tulis sebelum dikirim: filenya dihapus supaya tidak menumpuk di Berkas. */
export async function discardAttachment(projectId: unknown, fileId: unknown): Promise<{ ok: boolean }> {
  const user = await requireUser();
  const store = objectStore();
  const pid = idOf(projectId);
  const id = idOf(fileId);
  if (!store || !id || !pid || !canTouch(db(), user, "project", pid) || !isPendingAttach(db(), id, pid, user.id)) return { ok: false };
  try {
    return { ok: await removeFile(db(), store, id) };
  } catch (e) {
    return { ok: storeFailure(e).ok };
  }
}

export async function deleteFile(fd: FormData) {
  const user = await requireUser();
  const conn = db();
  const id = intOrNull(fd, "id");
  if (!canTouch(conn, user, "file", id)) redirect("/projects");
  const f = conn
    .prepare("SELECT f.project_id, f.content_id, f.board, f.drawing_id, c.publish_date FROM files f LEFT JOIN content_items c ON c.id=f.content_id WHERE f.id=?")
    .get(id) as { project_id: number; content_id: number | null; board: number; drawing_id: number | null; publish_date: string | null };
  // Dihapus dari halaman konten: kembali ke butir kontennya, bukan ke panel Berkas proyek.
  const fromContent = fd.get("from") === "konten" && f.content_id !== null && f.publish_date !== null;
  // Dihapus dari moodboard: kembali ke moodboard.
  const fromBoard = fd.get("from") === "moodboard" && f.board === 1;
  // Dihapus dari halaman gambar kerja: kembali ke gambarnya.
  const fromDrawing = fd.get("from") === "gambar" && f.drawing_id !== null;
  // Dihapus dari halaman Model 3D: kembali ke sana.
  const fromModel = fd.get("from") === "model";
  // Dihapus dari halaman Tur 360: kembali ke sana.
  const fromTour = fd.get("from") === "tur";
  const back = fromContent ? `/projects/${f.project_id}/konten?m=${f.publish_date!.slice(0, 7)}&open=${f.content_id}`
    : fromBoard ? `/projects/${f.project_id}/moodboard`
    : fromDrawing ? `/projects/${f.project_id}/gambar?open=${f.drawing_id}`
    : fromModel ? `/projects/${f.project_id}/model` : fromTour ? `/projects/${f.project_id}/tur` : `/projects/${f.project_id}`;
  const hash = fromContent ? `#c${f.content_id}` : fromBoard || fromModel || fromTour ? "" : fromDrawing ? `#g${f.drawing_id}` : "#berkas";
  const flash = (kind: "ok" | "err", msg: string) => `${back}${back.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}${hash}`;
  // Versi yang sedang direview atau sudah disetujui: removeFile mengembalikan gambarnya ke draf.
  const resets = !!conn.prepare("SELECT 1 FROM drawings WHERE review_file_id=? AND status IN ('review','disetujui')").get(id);
  // GLB yang dipakai sebagai benda tambahan: menghapusnya diam-diam akan menghilangkan bendanya dari tur.
  const used = modelsUsing(conn, id!);
  if (used.length) redirect(flash("err", m(`File ini dipakai sebagai benda tambahan di ${used.join(", ")}. Hapus bendanya dari model itu terlebih dahulu.`, `This file is used as an added object in ${used.join(", ")}. Delete the object from that model first.`)));
  const store = objectStore();
  let error: string | null = store ? null : OFF;
  if (store) {
    try {
      await removeFile(conn, store, id!);
    } catch (e) {
      error = storeFailure(e).error;
    }
  }
  if (error) redirect(flash("err", error));
  revalidatePath(`/projects/${f.project_id}`, "layout");
  redirect(flash("ok", resets ? m("File dihapus. Status gambar kerja kembali ke Draf.", "File deleted. The drawing status has been reset to Draft.") : m("File dihapus.", "File deleted.")));
}
