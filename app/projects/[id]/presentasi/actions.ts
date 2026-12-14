"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { AiError, draftDeck } from "@/lib/ai";
import { projectContext } from "@/lib/assistant";
import { db } from "@/lib/db";
import { addSlide, createDeck, deleteDeck, deleteSlide, insertDeckDraft, moveSlide, renameDeck, saveSlide } from "@/lib/decks";
import { intOrNull, str } from "@/lib/util";

// Presentasi dipakai kedua divisi; semua anggota divisi proyek (dan super admin) boleh mengubahnya.
type Proj = { id: number; agency: string; scope: string | null };

async function gate(fd: FormData): Promise<{ userId: number; p: Proj; list: string; deckId: number; deck: string }> {
  const user = await requireUser();
  const id = intOrNull(fd, "project_id");
  const p = id ? (db().prepare("SELECT id, agency, scope FROM projects WHERE id=?").get(id) as Proj | undefined) : undefined;
  if (!p || !canAccess(user, p.agency)) redirect("/projects");
  const list = `/projects/${p.id}/presentasi`;
  const deckId = intOrNull(fd, "deck_id") ?? 0;
  return { userId: user.id, p, list, deckId, deck: `${list}/${deckId}` };
}

/** Kembali dengan pesan. `at` = id elemen (slide) tempat pesan ditampilkan dan halaman digulir. */
function back(path: string, kind: "ok" | "err", msg: string, at?: string): never {
  redirect(`${path}?${at ? `at=${at}&` : ""}${kind}=${encodeURIComponent(msg)}${at ? `#${at}` : ""}`);
}

export async function newDeck(fd: FormData) {
  const { userId, p, list } = await gate(fd);
  const r = createDeck(db(), p.id, userId, str(fd, "title", 300));
  if (!r.ok) back(list, "err", r.error);
  back(`${list}/${r.id}`, "ok", "Presentasi dibuat. Isi slide sampulnya, lalu tambah slide berikutnya.");
}

export async function aiDeck(fd: FormData) {
  const { userId, p, list } = await gate(fd);
  if (!p.scope || p.scope.length < 20) back(list, "err", "Isi scope proyek dulu di halaman proyek (minimal 20 karakter) agar AI punya bahan.");
  const context = projectContext(db(), p.id);
  if (!context) back(list, "err", "Proyek tidak ditemukan.");
  let draft;
  try {
    draft = await draftDeck(context, userId);
  } catch (e) {
    if (!(e instanceof AiError)) console.error("[presentasi]", e);
    back(list, "err", e instanceof AiError ? e.message : "Terjadi kesalahan saat memanggil AI.");
  }
  const r = insertDeckDraft(db(), p.id, userId, draft);
  if (!r.ok) back(list, "err", r.error);
  back(`${list}/${r.id}`, "ok", `Kerangka ${r.slides} slide dari AI dibuat. Ini draf: periksa dan lengkapi setiap slide sebelum ditayangkan ke klien.`);
}

export async function renameDeckAction(fd: FormData) {
  const { p, deckId, deck } = await gate(fd);
  const r = renameDeck(db(), p.id, deckId, str(fd, "title", 300));
  back(deck, r.ok ? "ok" : "err", r.ok ? "Judul presentasi disimpan." : r.error);
}

export async function removeDeck(fd: FormData) {
  const { p, list, deckId } = await gate(fd);
  const ok = deleteDeck(db(), p.id, deckId);
  back(list, ok ? "ok" : "err", ok ? "Presentasi dihapus." : "Presentasi tidak ditemukan.");
}

export async function newSlide(fd: FormData) {
  const { p, deckId, deck } = await gate(fd);
  const r = addSlide(db(), p.id, deckId);
  if (!r.ok) back(deck, "err", r.error);
  back(deck, "ok", "Slide baru ditambahkan di akhir.", `s${r.id}`);
}

export async function saveSlideAction(fd: FormData) {
  const { p, deckId, deck } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = saveSlide(db(), p.id, deckId, id, { title: str(fd, "title", 300), body: str(fd, "body", 5000), fileId: intOrNull(fd, "file_id") });
  back(deck, r.ok ? "ok" : "err", r.ok ? "Slide disimpan." : r.error, `s${id}`);
}

async function move(fd: FormData, dir: -1 | 1) {
  const { p, deckId, deck } = await gate(fd);
  const id = intOrNull(fd, "id") ?? 0;
  const r = moveSlide(db(), p.id, deckId, id, dir);
  back(deck, r.ok ? "ok" : "err", r.ok ? "Urutan slide diubah." : r.error, `s${id}`);
}
export async function slideUp(fd: FormData) { await move(fd, -1); }
export async function slideDown(fd: FormData) { await move(fd, 1); }

export async function removeSlide(fd: FormData) {
  const { p, deckId, deck } = await gate(fd);
  const r = deleteSlide(db(), p.id, deckId, intOrNull(fd, "id") ?? 0);
  back(deck, r.ok ? "ok" : "err", r.ok ? "Slide dihapus." : r.error);
}
