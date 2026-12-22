"use server";

import { getKurs, rp } from "@/lib/money";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { addBoardNote, boardBrief, deleteBoardNote, MAX_BRIEF_NOTES, noteFromText } from "@/lib/moodboard";
import { AiError, writeMediaPrompt } from "@/lib/ai";
import { brandContext } from "@/lib/brands";
import { createJob, defaultModel, fitRatio, mediaUsage } from "@/lib/media";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { removeFile } from "@/lib/files";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Moodboard hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh mengubah.
type Proj = { id: number; agency: string; title: string; scope: string | null; brand_id: number | null };

async function gate(fd: FormData) {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, title, scope, brand_id FROM projects WHERE id=?").get(id) as Proj | undefined) : undefined;
  if (!p || p.agency !== "WPB" || !canAccess(user, p.agency)) redirect("/projects");
  return { user, userId: user.id, p, path: `/projects/${p.id}/moodboard` };
}

function back(path: string, kind: "ok" | "err", msg: string): never {
  redirect(`${path}?${kind}=${encodeURIComponent(msg)}`);
}

export async function addNote(fd: FormData) {
  const { userId, p, path } = await gate(fd);
  const r = addBoardNote(db(), p.id, userId, { title: str(fd, "title", 300), body: str(fd, "body", 3000), url: str(fd, "url", 2100) });
  if (!r.ok) back(path, "err", r.error);
  back(path, "ok", m("Catatan ditambahkan.", "Note added."));
}

export async function removeNote(fd: FormData) {
  const { p, path } = await gate(fd);
  const ok = deleteBoardNote(db(), p.id, intOrNull(fd, "id") ?? 0);
  back(path, ok ? "ok" : "err", ok ? m("Catatan dihapus.", "Note deleted.") : m("Catatan tidak ditemukan.", "Note not found."));
}


/**
 * Gambar konsep dari catatan moodboard: Claude menyusun prompt dari scope + catatan terpilih (+ Brand
 * Memory resmi bila proyeknya punya brand), lalu dikirim ke penyedia gambar lewat jalur Generate biasa (pagu,
 * batas aktif, simpan ke Berkas). Hasilnya otomatis tampil di Gambar referensi.
 */
export async function sendBoard(fd: FormData) {
  if (fd.get("do") === "gambar") return generateConcept(fd);
  const { userId, p, path } = await gate(fd);
  const n = noteFromText(str(fd, "text", 4000));
  if (!n.title) back(path, "err", m("Tulis catatan terlebih dahulu.", "Write a note first."));
  const r = addBoardNote(db(), p.id, userId, n);
  if (!r.ok) back(path, "err", r.error);
  redirect(path);
}

// Lampiran kotak tulis yang belum terkirim: berkas proyek biasa milik pengunggahnya, belum ditandai
// moodboard dan belum dipakai fitur lain. Parameter: (…, user_id) sesudah parameter kueri pemanggil.
const PENDING_ATTACH = `(board=0 AND uploaded_by=? AND content_id IS NULL AND drawing_id IS NULL AND pano=0
  AND NOT EXISTS (SELECT 1 FROM media_jobs j WHERE j.source_file_id=files.id OR j.file_id=files.id))`;

/** Lampiran dilepas dari kotak tulis sebelum dikirim: berkasnya dihapus supaya tidak menumpuk di Berkas. */
export async function discardAttachment(projectId: unknown, fileId: unknown): Promise<{ ok: boolean }> {
  const fd = new FormData();
  fd.set("project_id", String(projectId));
  const { user, p } = await gate(fd);
  const store = objectStore();
  const id = typeof fileId === "number" && Number.isSafeInteger(fileId) ? fileId : 0;
  if (!store || !db().prepare(`SELECT 1 FROM files WHERE id=? AND project_id=? AND ${PENDING_ATTACH}`).get(id, p.id, user.id)) return { ok: false };
  try {
    return { ok: await removeFile(db(), store, id) };
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[moodboard lampiran]", e);
    return { ok: false };
  }
}

async function generateConcept(fd: FormData) {
  const { user, p, path } = await gate(fd);
  const conn = db();
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) back(path, "err", m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  // Pagu media habis: jangan habiskan panggilan Claude untuk prompt yang tidak akan terkirim.
  const pre = mediaUsage(conn);
  if (pre.over) back(path, "err", m(`Batas anggaran media bulan ini (${rp(pre.budgetUsd, getKurs(conn))}) telah tercapai.`, `This month's media budget limit (${rp(pre.budgetUsd, getKurs(conn))}) has been reached.`));

  // Bahan prompt: scope + catatan terbaru (seperti konteks percakapan), tanpa perlu memilih satu per satu.
  const noteIds = conn.prepare("SELECT id FROM moodboard_notes WHERE project_id=? ORDER BY id DESC LIMIT ?").pluck().all(p.id, MAX_BRIEF_NOTES) as number[];
  const request = str(fd, "text", 1000);
  const brief = boardBrief(conn, p.id, noteIds);
  if (!brief.ok) back(path, "err", brief.error);
  if (brief.empty && !request) back(path, "err", m("Tulis arahan gambar atau lengkapi lingkup proyek terlebih dahulu.", "Write an image direction or complete the project scope first."));
  // Acuan: gambar moodboard, atau lampiran kotak tulis (diunggah orang ini, belum dipakai di mana pun).
  const sourceFileId = intOrNull(fd, "source_file_id");
  if (sourceFileId && !conn.prepare(`SELECT 1 FROM files WHERE id=? AND project_id=? AND status='ready' AND (board=1 OR ${PENDING_ATTACH})`).get(sourceFileId, p.id, user.id)) back(path, "err", m("Gambar lampiran tidak ditemukan. Lampirkan kembali.", "The attached image was not found. Attach it again."));
  const brand = p.brand_id ? brandContext(conn, user, p.brand_id) : null;

  let prompt: string;
  try {
    prompt = (await writeMediaPrompt({
      kind: "image",
      purpose: "gambar konsep desain untuk moodboard tim (bahan diskusi, bukan gambar kerja). Gaya visualisasi arsitektur/interior yang realistis.",
      context: brief.text,
      brand: brand?.text ?? null,
      instruction: request,
      edit: sourceFileId !== null,
    }, user.id)).prompt;
  } catch (e) {
    if (e instanceof AiError) back(path, "err", e.message);
    throw e;
  }

  const model = defaultModel(provider, "image", sourceFileId !== null);
  let r;
  try {
    r = await createJob(conn, store, provider, {
      projectId: p.id, userId: user.id, board: true, prompt, request,
      model,
      ratio: fitRatio(model, str(fd, "ratio", 10)),
      sourceFileId,
    });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[moodboard media]", e);
    back(path, "err", m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later."));
  }
  if (!r.ok) back(path, "err", r.error);
  // Lampiran yang terkirim jadi bagian moodboard (tampil di gelembung permintaannya).
  if (sourceFileId) conn.prepare("UPDATE files SET board=1 WHERE id=?").run(sourceFileId);
  redirect(path);
}
