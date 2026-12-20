"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AiError, writeMediaPrompt } from "@/lib/ai";
import { brandContext } from "@/lib/brands";
import { attachResult, contentBrief, contentItem } from "@/lib/contentMedia";
import { createJob, mediaModel, mediaUsage, VIDEO_ON } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";

// Alur konten hanya untuk proyek Studio Narta; semua anggota divisi proyek (dan super admin) boleh memakainya.
async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, brand_id FROM projects WHERE id=?").get(id) as { id: number; agency: string; brand_id: number | null } | undefined) : undefined;
  if (!p || p.agency !== "NRT" || !canAccess(user, p.agency)) redirect("/projects");
  return { user, p };
}

const usd = (n: number) => `US$ ${n.toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function back(projectId: number, month: string | null, contentId: number | null, kind: "ok" | "err", msg: string): never {
  const q = new URLSearchParams();
  if (month) q.set("m", month);
  if (contentId) q.set("open", String(contentId));
  q.set(kind, msg);
  redirect(`/projects/${projectId}/konten?${q}#c${contentId ?? ""}`);
}

/**
 * Visual AI untuk satu posting: gambar (Nano Banana 3, atau /edit dari lampiran gambar posting itu)
 * atau video 5 detik (Kling 2.6 Pro, dari teks atau dari lampiran gambar). Claude menyusun prompt dari
 * strategi + isi posting (+ Brand Memory resmi bila proyek punya brand).
 */
export async function generateContentMedia(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = contentItem(conn, p.id, intOrNull(fd, "content_id") ?? 0);
  if (!it) redirect(`/projects/${p.id}/konten`);
  const month = it.publish_date.slice(0, 7);
  const fail = (msg: string): never => back(p.id, month, it.id, "err", msg);

  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) fail("Generate belum aktif.");
  const pre = mediaUsage(conn);
  if (pre.over) fail(`Pagu generate bulan ini (${usd(pre.budgetUsd)}) udah habis.`);

  const video = fd.get("kind") === "video";
  if (video && !VIDEO_ON) fail("Video belum tersedia.");
  const sourceFileId = intOrNull(fd, "source_file_id");
  if (sourceFileId && !conn.prepare("SELECT 1 FROM files WHERE id=? AND project_id=? AND content_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp')").get(sourceFileId, p.id, it.id)) {
    fail("Gambar acuan harus lampiran gambar posting ini (JPG, PNG, atau WebP).");
  }
  const model = video ? (sourceFileId ? "kling26-i2v" : "kling26-t2v") : sourceFileId ? "nb3-edit" : "nb3";
  // Rasio yang tidak didukung model video (mis. 4:5) jatuh ke vertikal, format Reels/TikTok.
  const ratios = mediaModel(model)?.ratios ?? null;
  const asked = str(fd, "ratio", 10);
  const ratio = ratios ? (asked && ratios.includes(asked) ? asked : "9:16") : null;

  const brand = p.brand_id ? brandContext(conn, user, p.brand_id) : null;
  let prompt: string;
  try {
    prompt = (await writeMediaPrompt({
      kind: video ? "video" : "image",
      purpose: video
        ? "video pendek 5 detik untuk posting media sosial ini, sebagai draf visual yang ditinjau tim sebelum dipakai."
        : "visual untuk posting media sosial ini, sebagai draf yang ditinjau tim sebelum dipakai.",
      context: contentBrief(conn, p.id, it),
      brand: brand?.text ?? null,
      instruction: str(fd, "instruction", 1000),
      edit: sourceFileId !== null,
    }, user.id)).prompt;
  } catch (e) {
    if (e instanceof AiError) fail(e.message);
    throw e;
  }

  let r;
  try {
    r = await createJob(conn, store!, provider!, { projectId: p.id, userId: user.id, contentId: it.id, model, prompt, ratio, duration: video ? 5 : null, sourceFileId });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[konten media]", e);
    fail("Storage lagi bermasalah. Coba lagi nanti.");
  }
  if (!r!.ok) return fail(r!.error);
  back(p.id, month, it.id, "ok", `${video ? "Video" : "Gambar"} lagi dibuat (estimasi ${usd(r!.estUsd)}).`);
}

/** Pakai hasil AI sebagai lampiran posting (lampiran bisa terlihat klien lewat link pratinjau). */
export async function attachContentMedia(fd: FormData) {
  const { p } = await gate(fd);
  const r = attachResult(db(), p.id, intOrNull(fd, "job_id") ?? 0);
  const month = str(fd, "month", 7);
  if (!r.ok) back(p.id, month, intOrNull(fd, "content_id"), "err", r.error);
  back(p.id, month, r.contentId, "ok", "Dilampirkan ke posting.");
}
