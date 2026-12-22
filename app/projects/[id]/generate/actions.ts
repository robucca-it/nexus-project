"use server";

import { getKurs, rp } from "@/lib/money";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { cancelJob, createJob, mediaModel, syncJobs } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Generate dipakai kedua divisi; semua anggota divisi proyek (dan super admin) boleh memakainya.
// Biayanya dibatasi pagu media bulanan, bukan per orang.
async function gate(projectId: number | null): Promise<{ userId: number; projectId: number; path: string }> {
  const user = await requireUser();
  const p = projectId ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(projectId) as { id: number; agency: string } | undefined) : undefined;
  if (!p || !canAccess(user, p.agency)) redirect("/projects");
  return { userId: user.id, projectId: p.id, path: `/projects/${p.id}/generate` };
}

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}


export async function generate(fd: FormData) {
  const g = await gate(intOrNull(fd, "project_id"));
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) back(g.path, "err", m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  // Model 3D dibuat dari halaman Model 3D, bukan dari Generate.
  if (mediaModel(fd.get("model"))?.kind === "model") back(g.path, "err", m("Pilih jenis yang tersedia.", "Select an available type."));
  let r;
  try {
    r = await createJob(db(), store, provider, {
      projectId: g.projectId,
      userId: g.userId,
      model: fd.get("model"),
      prompt: str(fd, "prompt", 4000),
      ratio: str(fd, "ratio", 10),
      duration: intOrNull(fd, "duration"),
      audio: fd.get("audio") === "1",
      sourceFileId: intOrNull(fd, "source_file_id"),
    });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[media]", e);
    back(g.path, "err", m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
  if (!r.ok) back(g.path, "err", r.error);
  back(g.path, "ok", m(`Permintaan terkirim (estimasi ${rp(r.estUsd, getKurs(db()))}).`, `Request submitted (estimated ${rp(r.estUsd, getKurs(db()))}).`));
}

export async function cancel(fd: FormData) {
  const g = await gate(intOrNull(fd, "project_id"));
  const provider = mediaProvider();
  if (!provider) back(g.path, "err", m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  const r = await cancelJob(db(), provider, g.projectId, intOrNull(fd, "id") ?? 0);
  back(g.path, r.ok ? "ok" : "err", r.ok ? m("Dibatalkan. Tidak dikenai biaya.", "Cancelled. You were not charged.") : r.error);
}

/** Dipanggil berkala oleh halaman selama ada job aktif: majukan job proyek ini, kembalikan sisa yang aktif. */
export async function pollMedia(projectId: number): Promise<{ active: number }> {
  const g = await gate(Number.isSafeInteger(projectId) ? projectId : null);
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) return { active: 0 };
  try {
    return { active: await syncJobs(db(), store, provider, g.projectId) };
  } catch (e) {
    console.error("[media] sinkron gagal:", e);
    return { active: 0 };
  }
}
