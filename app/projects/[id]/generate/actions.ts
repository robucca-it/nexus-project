"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { cancelJob, createJob, syncJobs } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";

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

const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function generate(fd: FormData) {
  const g = await gate(intOrNull(fd, "project_id"));
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) back(g.path, "err", "Generate belum aktif di server ini.");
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
    back(g.path, "err", "Penyimpanan berkas bermasalah. Coba lagi sebentar lagi.");
  }
  if (!r.ok) back(g.path, "err", r.error);
  back(g.path, "ok", `Permintaan dikirim (perkiraan biaya ${usd(r.estUsd)}). Hasilnya muncul di bawah dan tersimpan di Berkas proyek.`);
}

export async function cancel(fd: FormData) {
  const g = await gate(intOrNull(fd, "project_id"));
  const provider = mediaProvider();
  if (!provider) back(g.path, "err", "Generate belum aktif di server ini.");
  const r = await cancelJob(db(), provider, g.projectId, intOrNull(fd, "id") ?? 0);
  back(g.path, r.ok ? "ok" : "err", r.ok ? "Permintaan dibatalkan sebelum diproses, jadi tidak ditagih." : r.error);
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
