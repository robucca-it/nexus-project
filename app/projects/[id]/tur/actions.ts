"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { REVIEW_LINK_DAYS } from "@/lib/config";
import { db } from "@/lib/db";
import { createTourShare, renameScene, revokeTourShare } from "@/lib/tour";
import { intOrNull, str } from "@/lib/util";

// Tur 360 hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh mengubahnya.
async function gate(fd: FormData): Promise<{ projectId: number; path: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(id) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { projectId: p.id, path: `/projects/${p.id}/tur` };
}
const back = (path: string, kind: "ok" | "err", msg: string): never => redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);

export async function renameTourScene(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const r = renameScene(db(), projectId, intOrNull(fd, "id") ?? 0, str(fd, "title", 200));
  back(path, r.ok ? "ok" : "err", r.ok ? "Nama ruang disimpan." : r.error);
}

export async function shareTour(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const r = createTourShare(db(), projectId);
  back(path, r.ok ? "ok" : "err", r.ok ? `Link klien dibuat, berlaku ${REVIEW_LINK_DAYS} hari. Salin dan kirim ke klien. Link lama, bila ada, tidak berlaku lagi.` : r.error);
}

export async function unshareTour(fd: FormData) {
  const { projectId, path } = await gate(fd);
  const ok = revokeTourShare(db(), projectId);
  back(path, ok ? "ok" : "err", ok ? "Link klien dicabut." : "Tidak ada link klien yang aktif.");
}
