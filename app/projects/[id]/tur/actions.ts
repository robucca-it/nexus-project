"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { REVIEW_LINK_DAYS } from "@/lib/config";
import { db } from "@/lib/db";
import { createTourShare, removeTourLink, renameScene, revokeTourShare, saveTourLink } from "@/lib/tour";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Tur 360 hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh mengubahnya.
async function gate(from: FormData | number): Promise<{ projectId: number; path: string }> {
  const user = await requireUser();
  const id = typeof from === "number" ? from : intOrNull(from, "project_id");
  const p = Number.isSafeInteger(id) ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(id) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { projectId: p.id, path: `/projects/${p.id}/tur` };
}
const back = (path: string, kind: "ok" | "err", msg: string): never => redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);

export async function renameTourScene(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const r = renameScene(db(), projectId, intOrNull(fd, "id") ?? 0, str(fd, "title", 200));
  back(path, r.ok ? "ok" : "err", r.ok ? m("Tersimpan.", "Saved.") : r.error);
}

/** Pasang atau geser titik pindah. Dipanggil penampil; hasilnya pesan kesalahan, atau null bila tersimpan. */
export async function placeTourLink(project: number, from: number, to: number, look: { lon: number; lat: number }): Promise<string | null> {
  const { projectId, path } = await gate(Number(project));
  const r = saveTourLink(db(), projectId, Number(from), Number(to), { lon: Number(look?.lon), lat: Number(look?.lat) });
  revalidatePath(path);
  return r.ok ? null : r.error;
}

/** Hapus jalur antara dua ruang. Jalur yang sudah tidak ada dianggap terhapus. */
export async function deleteTourLink(project: number, a: number, b: number): Promise<string | null> {
  const { projectId, path } = await gate(Number(project));
  removeTourLink(db(), projectId, Number(a), Number(b));
  revalidatePath(path);
  return null;
}

export async function shareTour(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const r = createTourShare(db(), projectId);
  back(path, r.ok ? "ok" : "err", r.ok ? m(`Tautan klien dibuat dan berlaku ${REVIEW_LINK_DAYS} hari. Tautan sebelumnya otomatis dinonaktifkan.`, `Client link created and valid for ${REVIEW_LINK_DAYS} days. The previous link has been deactivated.`) : r.error);
}

export async function unshareTour(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const ok = revokeTourShare(db(), projectId);
  back(path, ok ? "ok" : "err", ok ? m("Tautan klien dicabut.", "Client link revoked.") : m("Tidak ada tautan klien yang aktif.", "There is no active client link."));
}
