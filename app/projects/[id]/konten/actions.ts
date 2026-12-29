"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AiError, writeCaption } from "@/lib/ai";
import { brandContext } from "@/lib/brands";
import { AI_HASHTAGS, CAPTION_EXAMPLES } from "@/lib/captionPrompt";
import { isMonth } from "@/lib/calendar";
import { CONTENT_PLATFORMS, CONTENT_STATUSES, REVIEW_LINK_DAYS, isKey } from "@/lib/config";
import { ensureReviewLink, isMove, moveContents, normalizeHashtags, saveContentEdit } from "@/lib/content";
import { createRepliz, readKey } from "@/lib/repliz";
import { bestPosts, bestText } from "@/lib/socialInsight";
import { cancelPost, schedulePost } from "@/lib/socialSchedule";
import { objectStore } from "@/lib/storage";
import { intOrNull, isClock, isIsoDate, str, todayWIB } from "@/lib/util";
import { m, plural } from "@/lib/i18n";

// Alur konten hanya untuk proyek Studio Narta; semua anggota divisi proyek (dan super admin) boleh memakainya.
async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(id) as { id: number; agency: string } | undefined) : undefined;
  if (!p || p.agency !== "NRT" || !canAccess(user, p.agency)) redirect("/projects");
  return { user, p };
}


function back(projectId: number, month: string | null, contentId: number | null, kind: "ok" | "err", msg: string): never {
  const q = new URLSearchParams();
  if (month) q.set("m", month);
  if (contentId) q.set("open", String(contentId));
  q.set(kind, msg);
  redirect(`/projects/${projectId}/konten?${q}`);
}

const itemOf = (projectId: number, id: number | null) =>
  db().prepare("SELECT id, publish_date, platform, status FROM content_items WHERE id=? AND project_id=?").get(id, projectId) as { id: number; publish_date: string; platform: string; status: string } | undefined;

const isPlatform = (v: unknown): v is string => (CONTENT_PLATFORMS as readonly unknown[]).includes(v);
const NEED = m("Ide, tanggal, dan platform wajib diisi.", "Idea, date, and platform are required.");
const BAD_TIME = m("Jam tayang tidak valid.", "The publish time is not valid.");

/** Konten baru dari form Tambah konten. Visualnya diunggah browser setelah ini (lib/ui/ContentForm.tsx). */
export async function createContent(fd: FormData): Promise<{ ok: true; id: number; date: string } | { ok: false; error: string }> {
  const { p } = await gate(fd);
  const idea = str(fd, "idea", 500), date = str(fd, "publish_date", 10), platform = str(fd, "platform", 40);
  if (!idea || !date || !isIsoDate(date) || !isPlatform(platform)) return { ok: false, error: NEED };
  if (date < todayWIB()) return { ok: false, error: m("Tanggal tayang sudah lewat. Pilih hari ini atau setelahnya.", "The publish date has passed. Choose today or later.") };
  const time = str(fd, "publish_time", 5);
  if (time && !isClock(time)) return { ok: false, error: BAD_TIME };
  const id = Number(db().prepare("INSERT INTO content_items (project_id, publish_date, publish_time, platform, idea, caption, status) VALUES (?, ?, ?, ?, ?, ?, 'draf')")
    .run(p.id, date, time, platform, idea, str(fd, "caption", 5000)).lastInsertRowid);
  revalidatePath("/", "layout");
  return { ok: true, id, date };
}

const CaptionInput = z.object({ projectId: z.number().int().positive(), platform: z.string().max(40), idea: z.string().max(500), caption: z.string().max(5000) });

/** Sora menulis atau memperbaiki caption. Hasilnya hanya mengisi kolom di form; belum tersimpan sebelum tim menyimpannya. */
export async function draftCaption(input: unknown): Promise<{ ok: true; caption: string } | { ok: false; error: string }> {
  const user = await requireUser();
  const conn = db();
  const v = CaptionInput.safeParse(input);
  const p = v.success ? (conn.prepare("SELECT p.id, p.agency, p.brand_id, p.client_id, c.name AS client FROM projects p JOIN clients c ON c.id=p.client_id WHERE p.id=?").get(v.data.projectId) as
    { id: number; agency: string; brand_id: number | null; client_id: number; client: string } | undefined) : undefined;
  if (!v.success || !p || p.agency !== "NRT" || !canAccess(user, p.agency)) return { ok: false, error: m("Proyek tidak ditemukan.", "Project not found.") };
  const idea = v.data.idea.trim(), caption = v.data.caption.trim();
  if (!idea && !caption) return { ok: false, error: m("Isi ide terlebih dahulu.", "Enter an idea first.") };
  const guide = conn.prepare("SELECT brief, audience, tone, guardrails, examples FROM content_strategies WHERE project_id=?").get(p.id) as { brief: string; audience: string | null; tone: string | null; guardrails: string | null; examples: string | null } | undefined;
  try {
    const r = await writeCaption({
      clientName: p.client, platform: v.data.platform, idea, caption: caption || null, guide: guide ?? null, examples: guide?.examples ?? CAPTION_EXAMPLES,
      brand: p.brand_id ? (brandContext(conn, user, p.brand_id)?.text ?? null) : null, best: bestText(bestPosts(conn, user, p.client_id)),
    }, user.id);
    return { ok: true, caption: [r.caption.trim(), normalizeHashtags(r.hashtags).slice(0, AI_HASHTAGS).join(" ")].filter(Boolean).join("\n\n") };
  } catch (e) {
    if (e instanceof AiError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Simpan satu konten. Tombol yang ditekan (`to`) juga memindahkan statusnya; Simpan biasa tidak. */
export async function updateContent(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = itemOf(p.id, intOrNull(fd, "content_id"));
  if (!it) redirect(`/projects/${p.id}/konten`);
  const idea = str(fd, "idea", 500), date = str(fd, "publish_date", 10), platform = str(fd, "platform", 40);
  const seen = str(fd, "status_seen", 30) ?? it.status;
  const to = str(fd, "to", 30);
  // Platform lama di luar daftar tetap boleh disimpan apa adanya.
  if (!idea || !date || !isIsoDate(date) || !platform || (!isPlatform(platform) && platform !== it.platform)) back(p.id, it.publish_date.slice(0, 7), it.id, "err", NEED);
  const time = str(fd, "publish_time", 5);
  if (time && !isClock(time)) back(p.id, it.publish_date.slice(0, 7), it.id, "err", BAD_TIME);
  const month = date.slice(0, 7);
  const r = saveContentEdit(conn, { id: it.id, seenStatus: seen, status: to && ["draf", "review_klien", "disetujui", "terbit"].includes(to) ? to : seen, idea, platform, publishDate: date, publishTime: time, caption: str(fd, "caption", 5000) });
  revalidatePath("/", "layout");
  if (!r.found) redirect(`/projects/${p.id}/konten?m=${month}`);
  if (r.conflict) {
    const label = isKey(CONTENT_STATUSES, r.status) ? CONTENT_STATUSES[r.status] : r.status;
    back(p.id, month, it.id, "err", m(`Perubahan tersimpan, tetapi status tidak diubah karena sudah menjadi "${label}".`, `Changes saved, but the status was not updated because it is already "${label}".`));
  }
  if (to === "review_klien") {
    ensureReviewLink(conn, { projectId: p.id, month, userId: user.id, days: REVIEW_LINK_DAYS });
    back(p.id, month, it.id, "ok", m("Siap ditinjau. Salin tautan klien, lalu kirimkan kepada klien.", "Ready for review. Copy the client link and send it to the client."));
  }
  back(p.id, month, it.id, "ok", to === "disetujui" ? m("Konten ditandai disetujui.", "Content marked as approved.") : m("Perubahan tersimpan.", "Changes saved."));
}

/** Kirim ke klien atau tandai disetujui untuk konten yang dipilih di papan. */
export async function moveContent(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const month = str(fd, "month", 7), to = str(fd, "to", 30);
  if (!isMonth(month) || !isMove(to)) redirect(`/projects/${p.id}/konten`);
  const ids = fd.getAll("ids").map(Number).filter(Number.isSafeInteger).slice(0, 500);
  const n = moveContents(conn, { projectId: p.id, month, ids, to });
  if (n === 0) back(p.id, month, null, "err", m("Tidak ada yang berubah: status konten yang dipilih sudah lewat tahap ini.", "Nothing changed: the selected content is already past this stage."));
  if (to === "review_klien") ensureReviewLink(conn, { projectId: p.id, month, userId: user.id, days: REVIEW_LINK_DAYS });
  revalidatePath("/", "layout");
  back(p.id, month, null, "ok", to === "disetujui"
    ? m(`${n} konten ditandai disetujui.`, `${n} ${plural(n, "content item")} marked as approved.`)
    : m(`${n} konten siap ditinjau. Salin tautan klien, lalu kirimkan kepada klien.`, `${n} ${plural(n, "content item")} ready for review. Copy the client link and send it to the client.`));
}

/** Arahan yang dibaca Sora saat menulis caption. Pilar dan catatan lama di baris yang sama tidak disentuh. */
export async function saveGuide(fd: FormData) {
  const { p } = await gate(fd);
  db().prepare(
    `INSERT INTO content_strategies (project_id, brief, audience, tone, guardrails, examples, updated_at) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(project_id) DO UPDATE SET brief=excluded.brief, audience=excluded.audience, tone=excluded.tone, guardrails=excluded.guardrails, examples=excluded.examples, ai_generated=0, updated_at=excluded.updated_at`,
  ).run(p.id, str(fd, "brief", 8000) ?? "", str(fd, "audience", 1000), str(fd, "tone", 500), str(fd, "guardrails", 2000), str(fd, "examples", 3000) ?? "");
  back(p.id, str(fd, "month", 7), null, "ok", m("Arahan tersimpan.", "Guidance saved."));
}

// ---------- Unggah terjadwal (admin; hak akses diperiksa lagi di lib/socialSchedule.ts) ----------

export async function scheduleContent(fd: FormData) {
  const { user, p } = await gate(fd);
  const conn = db();
  const it = itemOf(p.id, intOrNull(fd, "content_id"));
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
  const it = itemOf(p.id, intOrNull(fd, "content_id"));
  if (!it) redirect(`/projects/${p.id}/konten`);
  const key = readKey(conn);
  const r = await cancelPost(conn, key && createRepliz(key), user, it.id);
  back(p.id, it.publish_date.slice(0, 7), it.id, r.ok ? "ok" : "err", r.ok ? m("Jadwal dibatalkan.", "Schedule cancelled.") : r.error);
}
