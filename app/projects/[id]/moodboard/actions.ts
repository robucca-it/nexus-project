"use server";

import { getKurs, rp } from "@/lib/money";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { db } from "@/lib/db";
import { addBoardNote, boardBrief, deleteBoardNote, MAX_BRIEF_NOTES, noteFromText } from "@/lib/moodboard";
import { AiError, planMaterials, readMediaContext } from "@/lib/ai";
import { mediaBrand } from "@/lib/mediaBrand";
import type { BriefFile } from "@/lib/briefFiles";
import { boardRatio, buildSheet, MAX_PHOTOS, readReference, teamPhotos } from "@/lib/materialBoard";
import { createJob, defaultModel, mediaModel, mediaUsage, type SheetMaterial } from "@/lib/media";
import { applyContext, historyText, mediaHistory, needsContext } from "@/lib/mediaContext";
import { mediaProvider } from "@/lib/mediaProvider";
import { objectStore, StoreError } from "@/lib/storage";
import { PENDING_ATTACH } from "@/lib/files";
import { intOrNull, str } from "@/lib/util";
import { m } from "@/lib/i18n";

// Moodboard hanya untuk proyek WP Build; semua anggota divisi proyek (dan super admin) boleh mengubah.
const STORE_DOWN = m("Penyimpanan sedang mengalami gangguan. Coba lagi nanti.", "Storage is temporarily unavailable. Try again later.");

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
 * Papan material (lib/materialBoard.ts): Claude memilih materialnya dari permintaan, scope, catatan, gambar
 * lampiran, dan Brand Memory resmi bila ada, lalu dikirim ke penyedia gambar lewat jalur Generate biasa (pagu,
 * batas aktif, simpan ke Berkas). Permintaan lanjutan tanpa lampiran ("kayunya lebih gelap") mengubah papan
 * sebelumnya di moodboard ini (lib/mediaContext.ts).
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

async function generateConcept(fd: FormData) {
  const { user, p, path } = await gate(fd);
  const conn = db();
  const store = objectStore();
  const provider = mediaProvider();
  if (!store || !provider) back(path, "err", m("Fitur pembuatan media belum aktif.", "Media generation is not enabled."));
  // Pagu media habis: jangan habiskan panggilan Claude untuk prompt yang tidak akan terkirim.
  const pre = mediaUsage(conn);
  if (pre.over) back(path, "err", m(`Batas anggaran media bulan ini (${rp(pre.budgetUsd, getKurs(conn))}) telah tercapai.`, `This month's media budget limit (${rp(pre.budgetUsd, getKurs(conn))}) has been reached.`));

  // Bahan: scope, catatan terbaru, pembelian, RAB, dan model 3D, tanpa perlu memilih satu per satu.
  const noteIds = conn.prepare("SELECT id FROM moodboard_notes WHERE project_id=? ORDER BY id DESC LIMIT ?").pluck().all(p.id, MAX_BRIEF_NOTES) as number[];
  const request = str(fd, "text", 1000);
  const brief = boardBrief(conn, p.id, noteIds);
  if (!brief.ok) back(path, "err", brief.error);
  if (brief.empty && !request) back(path, "err", m("Tulis arahan gambar atau lengkapi lingkup proyek terlebih dahulu.", "Write an image direction or complete the project scope first."));
  // Acuan: gambar moodboard, atau lampiran kotak tulis (diunggah orang ini, belum dipakai di mana pun).
  const sourceFileId = intOrNull(fd, "source_file_id");
  if (sourceFileId && !conn.prepare(`SELECT 1 FROM files WHERE id=? AND project_id=? AND status='ready' AND (board=1 OR ${PENDING_ATTACH})`).get(sourceFileId, p.id, user.id)) back(path, "err", m("Gambar lampiran tidak ditemukan. Lampirkan kembali.", "The attached image was not found. Attach it again."));
  const brand = mediaBrand(conn, user, p.id);

  const picked = str(fd, "ratio", 10);
  let ratio = picked === "auto" ? null : picked;
  let source = sourceFileId;
  let instruction = request;
  let ask: { model: string | undefined; prompt: string; ratio: string | null; sourceFileId: number | null; sheet?: SheetMaterial[]; photos?: Uint8Array[] } | null = null;
  try {
    const history = request ? mediaHistory(conn, p.id, user.id, { board: true }) : [];
    const row = mediaModel(defaultModel(provider, "image", source !== null));
    if (request && needsContext(row, history)) {
      const plan = await readMediaContext({ kind: "image", history: historyText(history), request, brand: brand?.text ?? null, board: { context: brief.text } }, user.id);
      const c = applyContext(history, row, plan, { text: request, ratio });
      if (!c.ok) back(path, "err", c.error);
      if (c.sourceFileId === null) {
        // Papan baru; prompt dari Claude hanya ada bila permintaannya perlu digabung dengan riwayat.
        if (c.request) instruction = `${request}\n\nMaksud lengkap: ${c.prompt}`;
        ratio ??= plan.ratio;
      } else if (history.some((h) => h.id === plan.target && h.sheet)) ask = c;
      // Gambar moodboard lama (ruang atau fasad) menjadi acuan untuk papan materialnya.
      else {
        source = c.sourceFileId;
        ratio = c.ratio;
      }
    }
    if (!ask) {
      // Lampiran wajib terbaca; foto tim lainnya di moodboard ini dilewati bila rusak.
      const photos: BriefFile[] = [];
      for (const id of new Set([...(source === null ? [] : [source]), ...teamPhotos(conn, p.id, MAX_PHOTOS)])) {
        if (photos.length >= MAX_PHOTOS) break;
        const ref = await readReference(conn, store, p.id, id);
        if (ref.ok) photos.push(ref.file);
        else if (id === source) back(path, "err", ref.error);
      }
      const sheet = buildSheet(await planMaterials({ context: brief.text, brand: brand?.text ?? null, instruction, photos, attached: source !== null }, user.id), photos.length, source !== null);
      if (!sheet) back(path, "err", m("AI tidak menemukan material untuk ditampilkan. Sebutkan material yang diinginkan.", "The AI found no materials to show. Name the materials you want."));
      const model = defaultModel(provider, "image", sheet.photos.length > 0);
      ask = { model, prompt: sheet.prompt, ratio: boardRatio(model, ratio), sourceFileId: source, sheet: sheet.materials, photos: sheet.photos.map((n) => photos[n - 1].data) };
    }
  } catch (e) {
    if (e instanceof AiError) back(path, "err", e.message);
    if (!(e instanceof StoreError)) throw e;
    console.error("[moodboard acuan]", e);
    back(path, "err", STORE_DOWN);
  }

  let r;
  try {
    r = await createJob(conn, store, provider, {
      projectId: p.id, userId: user.id, board: true, request, brandId: brand?.brandId,
      model: ask.model, prompt: ask.prompt, ratio: ask.ratio, sourceFileId: ask.sourceFileId, sheet: ask.sheet, photos: ask.photos,
    });
  } catch (e) {
    if (!(e instanceof StoreError)) throw e;
    console.error("[moodboard media]", e);
    back(path, "err", STORE_DOWN);
  }
  if (!r.ok) back(path, "err", r.error);
  // Lampiran yang terkirim jadi bagian moodboard (tampil di gelembung permintaannya).
  if (sourceFileId) conn.prepare("UPDATE files SET board=1 WHERE id=?").run(sourceFileId);
  redirect(path);
}
