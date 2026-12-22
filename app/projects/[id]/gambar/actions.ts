"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { REVIEW_LINK_DAYS } from "@/lib/config";
import { db } from "@/lib/db";
import { addDrawing, addTeamNote, createShare, deleteDrawing, requestReview, revokeShare } from "@/lib/drawings";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Review gambar hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh
// mengunggah versi, berkomentar, dan memutuskan. Siapa yang memutuskan tercatat di catatannya.
async function gate(fd: FormData): Promise<{ userId: number; projectId: number; path: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(id) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { userId: user.id, projectId: p.id, path: `/projects/${p.id}/gambar` };
}

/** Kembali ke halaman; `open` = gambar yang dibuka dan tempat pesan ditampilkan. */
function back(path: string, kind: "ok" | "err", msg: string, open?: number | null): never {
  redirect(`${path}?${open ? `open=${open}&` : ""}${kind}=${encodeURIComponent(msg)}${open ? `#g${open}` : ""}`);
}

export async function createDrawing(fd: FormData) {
  const { userId, projectId, path } = await gate(fd);
  const r = addDrawing(db(), projectId, userId, str(fd, "title", 300));
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", m("Gambar ditambahkan. Unggah versi pertamanya.", "Drawing added. Upload its first version."), r.id);
}

export async function removeDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const ok = deleteDrawing(db(), projectId, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? m("Gambar dihapus. File versinya tetap tersimpan di Berkas.", "Drawing deleted. Its version files remain in Files.") : m("Gambar tidak ditemukan.", "Drawing not found."));
}

export async function askReview(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = requestReview(db(), projectId, id);
  back(path, r.ok ? "ok" : "err", r.ok ? m("Versi terbaru dikirim untuk ditinjau.", "Latest version sent for review.") : r.error, id);
}

/** Komentar, setuju, atau revisi dari tim. Jenisnya diikat lewat .bind() di halaman dan diperiksa ulang di sini. */
export async function teamNote(kind: "komentar" | "setuju" | "revisi", fd: FormData) {
  const { userId, projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  if (kind !== "komentar" && kind !== "setuju" && kind !== "revisi") back(path, "err", m("Permintaan tidak valid.", "Invalid request."), id);
  const r = addTeamNote(db(), projectId, id, { userId, kind, body: str(fd, "body", 2100), seen: intOrNull(fd, "v") });
  if (!r.ok) back(path, "err", r.error, id);
  back(path, "ok", kind === "komentar" ? m("Komentar ditambahkan.", "Comment added.") : kind === "setuju" ? m("Gambar disetujui.", "Drawing approved.") : m("Revisi diminta.", "Revision requested."), id);
}

export async function shareDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = createShare(db(), projectId, id);
  back(path, r.ok ? "ok" : "err", r.ok ? m(`Tautan klien dibuat dan berlaku ${REVIEW_LINK_DAYS} hari. Tautan sebelumnya otomatis dinonaktifkan.`, `Client link created and valid for ${REVIEW_LINK_DAYS} days. The previous link has been deactivated.`) : r.error, id);
}

export async function unshareDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const ok = revokeShare(db(), projectId, id);
  back(path, ok ? "ok" : "err", ok ? m("Tautan klien dicabut.", "Client link revoked.") : m("Gambar tidak ditemukan.", "Drawing not found."), id);
}
