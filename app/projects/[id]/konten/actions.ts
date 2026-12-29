"use server";

import { getKurs, rp } from "@/lib/money";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AiError, writeMediaPrompt } from "@/lib/ai";
import { brandContext } from "@/lib/brands";
import { crossPost } from "@/lib/crossPost";
import { attachResult, contentBrief, contentItem } from "@/lib/contentMedia";
import { createJob, defaultModel, fitRatio, mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { createRepliz, readKey } from "@/lib/repliz";
import { cancelPost, schedulePost } from "@/lib/socialSchedule";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

// Alur konten hanya untuk proyek Studio Narta; semua anggota divisi proyek (dan super admin) boleh memakainya.
async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, brand_id FROM projects WHERE id=?").get(id) as { id: number; agency: string; brand_id: number | null } | undefined) : undefined;
  if (!p || p.agency !== "NRT" || !canAccess(user, p.agency)) redirect("/projects");
  return { user, p };
}


function back(projectId: number, month: string | null, contentId: number | null, kind: "ok" | "err", msg: string): never {
  const q = new URLSearchParams();
  if (month) q.set("m", month);
  if (contentId) q.set("open", String(contentId));
  q.set(kind, msg);
  redirect(`/projects/${projectId}/konten?${q}#c${contentId ?? ""}`);
}

/**
 * Visual AI untuk satu posting: gambar (Nano Banana 3 atau Seedream, atau ubah dari lampiran gambar posting itu)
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
  if (!store || !provider) fail(m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  const pre = mediaUsage(conn);
  if (pre.over) fail(m(`Batas anggaran media bulan ini (${rp(pre.budgetUsd, getKurs(conn))}) telah tercapai.`, `This month's media budget limit (${rp(pre.budgetUsd, getKurs(conn))}) has been reached.`));

  const video = fd.get("kind") === "video";
  const sourceFileId = intOrNull(fd, "source_file_id");
  if (sourceFileId && !conn.prepare("SELECT 1 FROM files WHERE id=? AND project_id=? AND content_id=? AND status='ready' AND mime IN ('image/jpeg','image/png','image/webp')").get(sourceFileId, p.id, it.id)) {
    fail(m("Gambar acuan harus berupa lampiran gambar pada konten ini (JPG, PNG, atau WebP).", "The reference image must be an image attached to this content item (JPG, PNG, or WebP)."));
  }
  const model = defaultModel(provider, video ? "video" : "image", sourceFileId !== null);
  if (!model) fail(video ? m("Video belum tersedia.", "Video is not available.") : m("Gambar belum tersedia.", "Images are not available."));
  const ratio = fitRatio(model, str(fd, "ratio", 10));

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
    fail(m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
  if (!r!.ok) return fail(r!.error);
  back(p.id, month, it.id, "ok", m(`${video ? "Video" : "Gambar"} sedang dibuat (estimasi ${rp(r!.estUsd, getKurs(conn))}).`, `${video ? "Video" : "Image"} generation in progress (estimated ${rp(r!.estUsd, getKurs(conn))}).`));
}

/** Pakai hasil AI sebagai lampiran posting (lampiran bisa terlihat klien lewat link pratinjau). */
export async function attachContentMedia(fd: FormData) {
  const { p } = await gate(fd);
  const r = attachResult(db(), p.id, intOrNull(fd, "job_id") ?? 0);
  const month = str(fd, "month", 7);
  if (!r.ok) back(p.id, month, intOrNull(fd, "content_id"), "err", r.error);
  back(p.id, month, r.contentId, "ok", m("Dilampirkan ke konten.", "Attached to the content item."));
}

/** Jadikan caption platform kedua sebagai konten sendiri (draf), dengan salinan visualnya. */
export async function createCrossPost(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = contentItem(conn, p.id, intOrNull(fd, "content_id") ?? 0);
  if (!it) redirect(`/projects/${p.id}/konten`);
  const month = it.publish_date.slice(0, 7);
  const r = await crossPost(conn, objectStore(), { projectId: p.id, contentId: it.id, userId: user.id });
  if (!r.ok) back(p.id, month, it.id, "err", r.error);
  back(p.id, month, r.id, r.missing ? "err" : "ok", r.missing
    ? m(`Konten ${r.platform} dibuat, tetapi ${r.missing} lampiran belum tersalin. Unggah kembali di bawah.`, `${r.platform} content created, but ${r.missing} ${plural(r.missing, "attachment")} could not be copied. Upload again below.`)
    : m(`Konten ${r.platform} dibuat sebagai draf.`, `${r.platform} content created as a draft.`));
}

// ---------- Unggah terjadwal (admin; hak akses diperiksa lagi di lib/socialSchedule.ts) ----------

export async function scheduleContent(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = contentItem(conn, p.id, intOrNull(fd, "content_id") ?? 0);
  if (!it) redirect(`/projects/${p.id}/konten`);
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const date = str(fd, "date", 10);
  const r = await schedulePost(conn, objectStore(), user, {
    contentId: it.id, accountId: intOrNull(fd, "account_id") ?? 0, date, time: str(fd, "time", 5),
    origin: `${/^(localhost|127\.0\.0\.1)(:|$)/.test(host) ? "http" : "https"}://${host}`,
  });
  if (!r.ok) back(p.id, it.publish_date.slice(0, 7), it.id, "err", r.error);
  back(p.id, date!.slice(0, 7), it.id, "ok", m("Unggahan dijadwalkan.", "Post scheduled."));
}

export async function cancelSchedule(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = contentItem(conn, p.id, intOrNull(fd, "content_id") ?? 0);
  if (!it) redirect(`/projects/${p.id}/konten`);
  const key = readKey(conn);
  const r = await cancelPost(conn, key && createRepliz(key), user, it.id);
  back(p.id, it.publish_date.slice(0, 7), it.id, r.ok ? "ok" : "err", r.ok ? m("Jadwal dibatalkan.", "Schedule cancelled.") : r.error);
}
