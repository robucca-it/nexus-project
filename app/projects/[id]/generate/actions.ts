"use server";

import { getKurs, rp } from "@/lib/money";
import { redirect } from "next/navigation";
import { requireUser, type SessionUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { AiError, aiStatus, brandDirection, checkSheet, readMediaContext } from "@/lib/ai";
import { brandPrompt, imageBrand, mediaBrand } from "@/lib/mediaBrand";
import { availableModels, cancelJob, createJob, editModelFor, MAX_PROMPT, mediaModel, mediaUsage, sourcePair, syncJobs } from "@/lib/media";
import { applyContext, autoRatio, historyText, mediaHistory, needsContext, type Resolved } from "@/lib/mediaContext";
import { checkSheets } from "@/lib/materialBoard";
import { parseMark } from "@/lib/markShape";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Generate dipakai kedua divisi; semua anggota divisi proyek (dan super admin) boleh memakainya.
// Biayanya dibatasi pagu media bulanan, bukan per orang.
async function gate(projectId: number | null): Promise<{ user: SessionUser; userId: number; projectId: number; path: string }> {
  const user = await requireUser();
  const p = projectId ? (db().prepare("SELECT id, agency FROM projects WHERE id=?").get(projectId) as { id: number; agency: string } | undefined) : undefined;
  if (!p || !canAccess(user, p.agency)) redirect("/projects");
  return { user, userId: user.id, projectId: p.id, path: `/projects/${p.id}/generate` };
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
  const conn = db();
  const row = mediaModel(fd.get("model"));
  const text = (str(fd, "prompt", 4000) ?? "").replace(/\r\n?/g, "\n").trim();
  const picked = str(fd, "ratio", 10);
  const ratio = picked === "auto" ? null : picked;
  const sourceFileId = intOrNull(fd, "source_file_id");
  let ask: Extract<Resolved, { ok: true }> = { ok: true, model: row?.key ?? "", prompt: text, ratio: autoRatio(row, ratio), sourceFileId, request: null };

  // Brand proyek ini, atau yang dipilih di ruang tanpa brand (Umum). Tanpa kunci Claude, ruang ini tetap jalan
  // seperti semula: teks dikirim apa adanya, tanpa brand dan tanpa riwayat.
  const ai = aiStatus().keySet;
  const brand = ai ? mediaBrand(conn, g.user, g.projectId, intOrNull(fd, "brand_id")) : null;
  // Masukan yang pasti ditolak createJob (terlalu pendek/panjang, anggaran habis) tidak perlu dibaca AI.
  const worth = ai && text.length >= 3 && text.length <= MAX_PROMPT && !mediaUsage(conn).over;
  const models = availableModels(provider);

  // Permintaan teks di ruang yang sudah berisi: baca riwayatnya dulu, supaya lanjutan mengubah gambar yang
  // dimaksud. Setelah itu brand ditempelkan ke permintaan yang belum disusun AI bersama brand.
  const history = mediaHistory(conn, g.projectId, g.userId);
  const pair = row ? sourcePair(row) : null;
  let branded = false;
  try {
    if (worth && needsContext(row, history) && models.some((x) => x.key === pair)) {
      const plan = await readMediaContext({ kind: row.kind === "video" ? "video" : "image", history: historyText(history), request: text, brand: brand?.text ?? null }, g.userId);
      const c = applyContext(history, row, plan, { text, ratio });
      if (!c.ok) back(g.path, "err", c.error);
      ask = c;
      branded = c.request !== null;
    }
    if (worth && brand && !branded && row && models.some((x) => x.key === ask.model) && (!row.source || sourceFileId)) {
      const b = await brandPrompt({ kind: row.kind, text: ask.prompt, brand, edit: ask.sourceFileId !== null, max: MAX_PROMPT }, (d) => brandDirection(d, g.userId));
      if (!b.ok) back(g.path, "err", b.error);
      ask = { ...ask, prompt: b.prompt, request: text };
    }
  } catch (e) {
    // Tidak diteruskan tanpa konteks atau brand: hasilnya bisa tidak berhubungan dan tetap ditagih.
    if (e instanceof AiError) back(g.path, "err", e.message);
    throw e;
  }

  let r;
  try {
    r = await createJob(conn, store, provider, {
      projectId: g.projectId,
      userId: g.userId,
      model: ask.model,
      prompt: ask.prompt,
      request: ask.request,
      brandId: brand?.brandId,
      ratio: ask.ratio,
      duration: intOrNull(fd, "duration"),
      audio: fd.get("audio") === "1",
      sourceFileId: ask.sourceFileId,
    });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[media]", e);
    back(g.path, "err", m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
  if (!r.ok) back(g.path, "err", r.error);
  back(g.path, "ok", m(`Permintaan terkirim (estimasi ${rp(r.estUsd, getKurs(db()))}).`, `Request submitted (estimated ${rp(r.estUsd, getKurs(db()))}).`));
}

export type EditMarkedInput = { projectId: number; fileId: number; text: string; mark: string; board: boolean };

/**
 * Ubah hanya bagian yang ditandai di satu gambar (tombol "Tandai bagian" di pratinjau, juga dari Moodboard).
 * Kesalahan dikembalikan, bukan dialihkan, supaya tanda dan tulisannya tidak hilang.
 */
export async function editMarked(p: EditMarkedInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const no = (error: string) => ({ ok: false as const, error });
  const g = await gate(Number.isSafeInteger(p?.projectId) ? p.projectId : null);
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) return no(m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  const mark = parseMark(p.mark);
  if (!mark) return no(m("Tandai bagian yang ingin diubah terlebih dahulu.", "Mark the part you want to change first."));
  if (typeof p.text !== "string" || !Number.isSafeInteger(p.fileId)) return no(m("Permintaan tidak valid.", "Invalid request."));
  const conn = db();
  // Moodboard hanya ada di WP Build.
  const board = p.board === true && conn.prepare("SELECT agency FROM projects WHERE id=?").pluck().get(g.projectId) === "WPB";
  const text = p.text.replace(/\r\n?/g, "\n").trim();
  const brand = aiStatus().keySet ? mediaBrand(conn, g.user, g.projectId, imageBrand(conn, g.projectId, p.fileId)) : null;
  try {
    let prompt = text;
    if (brand && text.length >= 3 && text.length <= MAX_PROMPT && !mediaUsage(conn).over) {
      const b = await brandPrompt({ kind: "image", text, brand, edit: true, marked: true, max: MAX_PROMPT }, (d) => brandDirection(d, g.userId));
      if (!b.ok) return no(b.error);
      prompt = b.prompt;
    }
    const r = await createJob(conn, store, provider, {
      projectId: g.projectId, userId: g.userId, board, mark, sourceFileId: p.fileId, brandId: brand?.brandId,
      model: editModelFor(conn, provider, g.projectId, p.fileId), prompt, request: p.text,
    });
    if (!r.ok) return no(r.error);
    return { ok: true };
  } catch (e) {
    if (e instanceof AiError) return no(e.message);
    if (!(e instanceof StoreError)) throw e;
    console.error("[media tanda]", e);
    return no(m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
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
    const active = await syncJobs(db(), store, provider, g.projectId);
    if (aiStatus().keySet) await checkSheets(db(), store, g.projectId, (file, materials) => checkSheet(file, materials, g.userId));
    return { active };
  } catch (e) {
    console.error("[media] sinkron gagal:", e);
    return { active: 0 };
  }
}
