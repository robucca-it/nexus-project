"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { REVIEW_LINK_DAYS } from "@/lib/config";
import { db } from "@/lib/db";
import { addDrawing, addTeamNote, createShare, deleteDrawing, requestReview, revokeShare } from "@/lib/drawings";
import { intOrNull, str } from "@/lib/util";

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
  back(path, "ok", "Gambar dibuat. Unggah versi pertamanya, lalu minta review.", r.id);
}

export async function removeDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const ok = deleteDrawing(db(), projectId, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? "Gambar dan catatannya dihapus. Berkas versinya tetap ada di panel Berkas proyek." : "Gambar tidak ditemukan.");
}

export async function askReview(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = requestReview(db(), projectId, id);
  back(path, r.ok ? "ok" : "err", r.ok ? "Versi terbaru dikirim untuk direview." : r.error, id);
}

/** Komentar, setuju, atau revisi dari tim. Jenisnya diikat lewat .bind() di halaman dan diperiksa ulang di sini. */
export async function teamNote(kind: "komentar" | "setuju" | "revisi", fd: FormData) {
  const { userId, projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  if (kind !== "komentar" && kind !== "setuju" && kind !== "revisi") back(path, "err", "Permintaan tidak valid.", id);
  const r = addTeamNote(db(), projectId, id, { userId, kind, body: str(fd, "body", 2100), seen: intOrNull(fd, "v") });
  if (!r.ok) back(path, "err", r.error, id);
  back(path, "ok", kind === "komentar" ? "Komentar ditambahkan." : kind === "setuju" ? "Gambar disetujui." : "Revisi diminta.", id);
}

export async function shareDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = createShare(db(), projectId, id);
  back(path, r.ok ? "ok" : "err", r.ok ? `Link klien dibuat, berlaku ${REVIEW_LINK_DAYS} hari. Salin dan kirim ke klien. Klien hanya melihat versi yang dikirim untuk direview. Link lama, bila ada, tidak berlaku lagi.` : r.error, id);
}

export async function unshareDrawing(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const ok = revokeShare(db(), projectId, id);
  back(path, ok ? "ok" : "err", ok ? "Link klien dicabut." : "Gambar tidak ditemukan.", id);
}
